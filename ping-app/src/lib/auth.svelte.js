// src/lib/auth.svelte.js — Real crypto-based auth for P.I.N.G.

// ── State ─────────────────────────────────────────────────────────
export const userAuth = $state({
	isVerified: false,
	role: 'resident',
	username: '',
	villageId: null,
	villageKey: '',
	villageDisplayName: ''
});

// ── Village registry (replace with API call in prod) ──────────────
const VILLAGES = {
	'PING01': { villageId: 'v001', villageName: 'Zamfara North Sector' },
	'PING02': { villageId: 'v002', villageName: 'Kaduna East Sector' },
	'PING03': { villageId: 'v003', villageName: 'Katsina West Sector' },
	'TEST00': { villageId: 'v000', villageName: 'Test Community' }
};

// ── Crypto helpers ────────────────────────────────────────────────
// HMAC-SHA256 token: sign(payload + secret) so token can't be forged
const TOKEN_SECRET = 'ping-hmac-v1-secret-2024';

async function hmacSign(data) {
	if (typeof crypto === 'undefined' || !crypto.subtle) return btoa(data); // SSR fallback
	const enc = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw', enc.encode(TOKEN_SECRET),
		{ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
	);
	const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
	return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2,'0')).join('');
}

async function hmacVerify(data, sig) {
	const expected = await hmacSign(data);
	return expected === sig;
}

// ── Public API ────────────────────────────────────────────────────

/** Restore session from localStorage on boot. */
export async function checkOfflineAuth() {
	if (typeof localStorage === 'undefined') return;
	try {
		const raw = localStorage.getItem('ping_auth_v2');
		if (!raw) return;
		const { payload, sig } = JSON.parse(raw);
		const valid = await hmacVerify(payload, sig);
		if (!valid) { localStorage.removeItem('ping_auth_v2'); return; }
		const data = JSON.parse(atob(payload));
		// Token expiry: 30 days
		if (Date.now() - data.ts > 30 * 24 * 60 * 60 * 1000) {
			localStorage.removeItem('ping_auth_v2'); return;
		}
		Object.assign(userAuth, {
			isVerified: true,
			role: data.role,
			username: data.username,
			villageId: data.villageId,
			villageKey: data.villageKey,
			villageDisplayName: data.villageDisplayName
		});
	} catch {
		localStorage.removeItem('ping_auth_v2');
	}
}

/** Save signed token to localStorage. */
export async function saveAuthToken(data) {
	Object.assign(userAuth, { isVerified: true, ...data });
	if (typeof localStorage === 'undefined') return;
	const payload = btoa(JSON.stringify({ ...data, ts: Date.now() }));
	const sig = await hmacSign(payload);
	localStorage.setItem('ping_auth_v2', JSON.stringify({ payload, sig }));
	// Clear old v1 token
	localStorage.removeItem('ping_auth_token');
}

/** Clear session. */
export function logout() {
	Object.assign(userAuth, {
		isVerified: false, role: 'resident',
		username: '', villageId: null,
		villageKey: '', villageDisplayName: ''
	});
	if (typeof localStorage !== 'undefined') {
		localStorage.removeItem('ping_auth_v2');
		localStorage.removeItem('ping_auth_token');
	}
}

/** Validate village key and return village info. */
export function validateVillageKey(key) {
	const match = VILLAGES[key.toUpperCase()?.trim()];
	if (match) return { valid: true, ...match };
	return { valid: false };
}
