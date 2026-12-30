#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultScriptPath = path.join(repoRoot, 'public', 'quick_start.sh');
const defaultTrustedKeysPath = path.join(repoRoot, 'scripts', 'release-public-keys.pem');
const BEGIN = "EMBEDDED_RELEASE_PUBKEY_PEM=$(cat <<'IPANEL_RELEASE_PUBKEY_EOF'\n";
const END = 'IPANEL_RELEASE_PUBKEY_EOF\n)';
const PEM_RE = /-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/g;

function normalizeRsaPubPem(pem) {
    const keyObj = crypto.createPublicKey(pem);
    if (keyObj.asymmetricKeyType !== 'rsa') throw new Error('Release public key must be RSA');
    const bits = keyObj.asymmetricKeyDetails?.modulusLength || 0;
    if (bits < 3072) throw new Error(`Release public key must be RSA-3072 or stronger (got ${bits})`);
    const normalizedPem = keyObj.export({ type: 'spki', format: 'pem' }).toString();
    const der = keyObj.export({ type: 'spki', format: 'der' });
    const kid = crypto.createHash('sha256').update(der).digest('hex').slice(0, 16);
    const pemSha256 = crypto.createHash('sha256').update(Buffer.from(normalizedPem, 'utf8')).digest('hex');
    return { normalizedPem, der, kid, bits, pemSha256 };
}

function extractPemBlocks(text) {
    return String(text || '').match(PEM_RE) || [];
}

export function embedReleasePubkey(pubkeyPem, scriptText, trustedPemText = '') {
    const info = normalizeRsaPubPem(pubkeyPem);
    const normalized = info.normalizedPem.trimEnd();
    const start = scriptText.indexOf(BEGIN);
    if (start === -1) throw new Error('Embedded public key start marker not found in script');
    const end = scriptText.indexOf(END, start + BEGIN.length);
    if (end === -1) throw new Error('Embedded public key end marker not found in script');
    const replacement = `${BEGIN}${normalized}\n${END}`;
    const nextScript = scriptText.slice(0, start) + replacement + scriptText.slice(end + END.length);

    const trustedBlocks = extractPemBlocks(trustedPemText);
    const trustedInfos = trustedBlocks.map(normalizeRsaPubPem);
    const exists = trustedInfos.some((t) => t.kid === info.kid && Buffer.compare(t.der, info.der) === 0);
    const header = trustedBlocks.length === 0 ? '' : trustedPemText.trimEnd() + '\n';
    const nextTrusted = exists ? trustedPemText : `${header}${info.normalizedPem}`;

    return { script: nextScript, kid: info.kid, bits: info.bits, pemSha256: info.pemSha256, pem: info.normalizedPem, trustedPem: nextTrusted };
}

export function verifyEmbeddedPubkeys(scriptText, trustedPemText) {
    const start = scriptText.indexOf(BEGIN);
    const end = scriptText.indexOf(END, start + 1);
    if (start === -1 || end === -1) throw new Error('Embedded public key markers not found in quick_start.sh');
    const inner = scriptText.slice(start + BEGIN.length, end);
    if (inner.includes('RELEASE_SIGNING_PUBLIC_KEY_PLACEHOLDER')) {
        throw new Error('quick_start.sh still contains the release public key placeholder; embed the real release public key first');
    }
    const embedded = extractPemBlocks(inner);
    if (embedded.length === 0) throw new Error('No embedded release public key found in quick_start.sh');
    const leftover = inner.replace(PEM_RE, '');
    if (/[^ \t\r\n#]/.test(leftover.replace(/^#[^\n]*$/gm, ''))) {
        throw new Error('Unexpected non-PEM content inside embedded public key block');
    }

    const trusted = extractPemBlocks(trustedPemText).map(normalizeRsaPubPem);
    if (trusted.length === 0) throw new Error('scripts/release-public-keys.pem contains no trusted release public key');
    const kids = [];
    for (const pem of embedded) {
        const info = normalizeRsaPubPem(pem);
        const match = trusted.some((t) => t.der.equals(info.der));
        if (!match) throw new Error(`Embedded release public key kid=${info.kid} is not listed in scripts/release-public-keys.pem`);
        kids.push(info.kid);
    }
    return { kids };
}

export function main(argv = process.argv.slice(2)) {
    const current = fs.readFileSync(defaultScriptPath, 'utf8');
    if (argv.includes('--verify-embedded')) {
        const keysFlagIdx = argv.indexOf('--keys');
        const trustedPath = keysFlagIdx >= 0 ? argv[keysFlagIdx + 1] : defaultTrustedKeysPath;
        const res = verifyEmbeddedPubkeys(current, fs.readFileSync(trustedPath, 'utf8'));
        console.log(`Embedded release public key(s) verified against trusted keys: ${res.kids.join(',')}`);
        return res;
    }
    const pubkeyPath = argv.find((a) => !a.startsWith('--'));
    if (!pubkeyPath) throw new Error('Usage: node scripts/embed-release-pubkey.mjs <release-public-key.pem> | --verify-embedded');
    const pem = fs.readFileSync(pubkeyPath, 'utf8');
    const currentTrusted = fs.existsSync(defaultTrustedKeysPath) ? fs.readFileSync(defaultTrustedKeysPath, 'utf8') : '';
    const result = embedReleasePubkey(pem, current, currentTrusted);
    if (argv.includes('--check')) {
        verifyEmbeddedPubkeys(result.script, result.trustedPem);
        if (result.script !== current) throw new Error('quick_start.sh embedded key differs from provided public key');
    } else {
        fs.writeFileSync(defaultScriptPath, result.script, { mode: 0o755 });
        fs.writeFileSync(defaultTrustedKeysPath, result.trustedPem);
    }
    console.log(`Release public key ready: kid=${result.kid} bits=${result.bits} pemSha256=${result.pemSha256}`);
    return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        main();
    } catch (err) {
        console.error(err instanceof Error ? err.message : err);
        process.exit(1);
    }
}
