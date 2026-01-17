import {
  generateSecretKey, getPublicKey, finalizeEvent,
  SimplePool, nip19
} from 'nostr-tools';
import { hexToBytes, bytesToHex } from '@noble/hashes/utils.js';
import { CashuMint, CashuWallet } from '@cashu/cashu-ts';
import prompts from 'prompts';
import dotenv from 'dotenv';
import fs from 'fs';

dotenv.config();

// --- 1. 환경 변수 로드 및 키 초기화 ---
let nSec = process.env.NOSTR_SECRET_KEY;
let p2pkSec = process.env.CASHU_P2PK_SECRET_KEY;

if (!nSec) {
  nSec = bytesToHex(generateSecretKey());
  console.log(`✨ 새 Nostr Secret Key 생성됨`);
}
if (!p2pkSec) {
  p2pkSec = bytesToHex(generateSecretKey());
  console.log(`✨ 새 Cashu P2PK Secret Key 생성됨`);
}

// .env 업데이트 (키가 새로 생성된 경우)
const envConfig = `NOSTR_SECRET_KEY=${nSec}\nCASHU_P2PK_SECRET_KEY=${p2pkSec}\nDEFAULT_RELAYS=${process.env.DEFAULT_RELAYS || 'wss://relay.damus.io,wss://nos.lol'}\nDEFAULT_MINT=${process.env.DEFAULT_MINT || 'https://8333.pw'}`; 
fs.writeFileSync('.env', envConfig);

const posSK = hexToBytes(nSec);
const posPK = getPublicKey(posSK); // Returns Hex String in v2
const p2pkSK = hexToBytes(p2pkSec);
const p2pkPK = getPublicKey(p2pkSK); // Returns Hex String in v2

const pool = new SimplePool();
let currentRelays = (process.env.DEFAULT_RELAYS || '').split(',');
let currentMint = process.env.DEFAULT_MINT || 'https://8333.pw';

// --- 2. 유틸리티 기능 ---
const printStatus = () => {
  console.log('\n' + '='.repeat(50));
  console.log(`[현재 설정 상태]`);
  console.log(`Nostr Pubkey : ${nip19.npubEncode(posPK)}`);
  console.log(`P2PK Pubkey  : 02${p2pkPK}`);
  console.log(`Relays       : ${currentRelays.join(', ')}`);
  console.log(`Mint         : ${currentMint}`);
  console.log('='.repeat(50) + '\n');
};

// --- 3. 메인 인터페이스 ---
async function main() {
  printStatus();

  while (true) {
    const response = await prompts({
      type: 'select',
      name: 'action',
      message: '수행할 작업을 선택하세요',
      choices: [
        { title: '📡 NIP-65(릴레이) & NIP-10019(민트) Announce 발행', value: 'announce' },
        { title: '🔍 사용자 정보 조회 (NIP-65, 10019)', value: 'fetch' },
        { title: '👂 Nutzap(kind:9321) 실시간 리스닝 시작', value: 'listen' },
        { title: '⚙️ 설정 수정 (릴레이, 민트, 키)', value: 'settings' },
        { title: '❌ 종료', value: 'exit' }
      ]
    });

    if (response.action === 'exit') process.exit(0);

    if (response.action === 'fetch') {
      const { pubkeyInput } = await prompts({
        type: 'text',
        name: 'pubkeyInput',
        message: '조회할 Public Key 입력 (npub 또는 hex)',
        initial: nip19.npubEncode(posPK)
      });

      let targetPubkey = pubkeyInput.trim();
      try {
        if (targetPubkey.startsWith('npub')) {
          const decode = nip19.decode(targetPubkey);
          if (decode.type === 'npub') targetPubkey = decode.data as string;
        }
      } catch (e) {
        console.error('❌ 유효하지 않은 Public Key입니다.');
        continue;
      }

      console.log(`\n🔍 ${targetPubkey} 조회 중...`);
      
      const nip65 = await pool.get(currentRelays, { authors: [targetPubkey], kinds: [10002] });
      const nip10019 = await pool.get(currentRelays, { authors: [targetPubkey], kinds: [10019] });

      console.log('\n--- 📡 NIP-65 (Relay List) ---');
      if (nip65) {
        const relays = nip65.tags.filter(t => t[0] === 'r').map(t => t[1]);
        console.log(relays.length > 0 ? relays.join('\n') : '이벤트는 있으나 릴레이가 없습니다.');
        console.log(`(Event ID: ${nip65.id})`);
      } else {
        console.log('❌ 이벤트(kind:10002)를 찾을 수 없습니다.');
      }

      console.log('\n--- 🏦 NIP-10019 (Mint Info) ---');
      if (nip10019) {
        const mints = nip10019.tags.filter(t => t[0] === 'mint').map(t => t[1]);
        const pubkeys = nip10019.tags.filter(t => t[0] === 'pubkey').map(t => t[1]);
        const relays = nip10019.tags.filter(t => t[0] === 'relay').map(t => t[1]);
        
        console.log(`Mints  : ${mints.join(', ') || '없음'}`);
        console.log(`Pubkeys: ${pubkeys.join(', ') || '없음'}`);
        console.log(`Relays : ${relays.join(', ') || '없음'}`);
        console.log(`(Event ID: ${nip10019.id})`);
      } else {
        console.log('❌ 이벤트(kind:10019)를 찾을 수 없습니다.');
      }
    }

    if (response.action === 'announce') {
      console.log('⏳ 이벤트 발행 중...');
      
      // NIP-65
      const rEvent = finalizeEvent({
        kind: 10002,
        created_at: Math.floor(Date.now() / 1000),
        tags: currentRelays.map(r => ['r', r]),
        content: '',
      }, posSK);
      
      // NIP-10019
      const nEvent = finalizeEvent({
        kind: 10019,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ...currentRelays.map(r => ['relay', r]),
          ['mint', currentMint],
          ['pubkey', p2pkPK]
        ],
        content: '',
      }, posSK);

      await Promise.all(pool.publish(currentRelays, rEvent));
      await Promise.all(pool.publish(currentRelays, nEvent));
      
      console.log(`✅ Announce 완료! (10002, 10019)`);
      console.log(`🔗 확인: https://njump.me/${nip19.npubEncode(posPK)}`);
    }

    if (response.action === 'listen') {
      console.log(`\n🎧 [${currentRelays.join(', ')}] 리스닝 중... (Ctrl+C로 메뉴 복귀)`);
      pool.subscribeMany(currentRelays, [{ kinds: [9321], '#p': [posPK] }], {
        onevent(event) {
          console.log(`\n🔔 Nutzap 감지! ID: ${event.id}`);
          const proof = JSON.parse(event.tags.find(t => t[0] === 'proof')?.[1] || '{}');
          console.log(`💰 금액: ${proof.amount} sat | Mint: ${event.tags.find(t => t[0] === 'u')?.[1]}`);
          console.log(`📝 내용: ${event.content}`);
          // 정산 로직은 여기에 추가 가능
        }
      });
    }

    if (response.action === 'settings') {
      const edit = await prompts([
        {
          type: 'text',
          name: 'relays',
          message: '릴레이 목록 (쉼표 구분)',
          initial: currentRelays.join(',')
        },
        {
          type: 'text',
          name: 'mint',
          message: '수취용 민트 URL',
          initial: currentMint
        }
      ]);
      currentRelays = edit.relays.split(',');
      currentMint = edit.mint;
      console.log('✅ 설정이 임시 적용되었습니다.');
    }
  }
}

main().catch(console.error);
