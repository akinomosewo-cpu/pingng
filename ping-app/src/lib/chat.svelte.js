// src/lib/chat.svelte.js
// Real-time cross-device community chat for P.I.N.G.
//
// Transport stack (automatic, best available):
//   1. Supabase Realtime  — cross-device, cross-browser, real-time WebSocket
//   2. BroadcastChannel   — same device, cross-tab, instant (always on)
//   3. localStorage event — same device, cross-tab, fallback for old browsers
//   4. Bluetooth relay    — cross-device over BLE mesh when connected

import { supabase, isSupabaseReady } from './supabase.js';

const STORE_KEY = 'ping_chat_v2';
const BC_PREFIX = 'ping-chat';
const MAX_MSGS  = 150;

// ── State ──────────────────────────────────────────────────────────
export const chatState = $state({
	/** @type {Array<{id:string,from:string,msg:string,ts:number,self:boolean,status:'sent'|'delivered'|'offline'}>} */
	messages:     [],
	onlineCount:  0,
	typingUsers:  [],   // ['Alice', 'Bob']
	transport:    'none',   // 'supabase'|'broadcast'|'storage'|'bluetooth'|'none'
	connected:    false,
	error:        ''
});

// ── Private ────────────────────────────────────────────────────────
let realtimeChannel = null;    // Supabase channel
let broadcastCh     = null;    // BroadcastChannel
let currentVillage  = null;
let currentUser     = null;
let typingTimer     = null;
let bleRelay        = null;    // injected BLE send fn

// ── Public API ─────────────────────────────────────────────────────

/**
 * Initialise chat for a village. Call once on mount.
 * @param {{ villageId: string, username: string }} opts
 */
export function initChat({ villageId, username }) {
	currentVillage = villageId;
	currentUser    = username;
	chatState.error = '';

	loadHistory(villageId);
	openBroadcastChannel(villageId);
	listenStorageEvent(villageId);

	if (isSupabaseReady) {
		connectSupabase(villageId, username);
	} else {
		chatState.transport = broadcastCh ? 'broadcast' : 'storage';
	}
}

/** Set a BLE relay function. Called when mesh connects. */
export function setBLERelay(fn) {
	bleRelay = fn;
	if (chatState.transport !== 'supabase') chatState.transport = 'bluetooth';
}

/** Clear BLE relay when mesh disconnects. */
export function clearBLERelay() {
	bleRelay = null;
	if (chatState.transport === 'bluetooth') {
		chatState.transport = broadcastCh ? 'broadcast' : 'storage';
	}
}

/** Inject a message received from BLE (called from dashboard). */
export function receiveBLEMessage(pkt) {
	if (!pkt?.msg || pkt.from === currentUser) return;
	push({ id: `ble-${Date.now()}`, from: pkt.from ?? 'Mesh', msg: pkt.msg, ts: pkt.ts ?? Date.now(), self: false, status: 'delivered' });
}

/**
 * Send a message. Returns the transport used.
 * @param {string} text
 */
export async function sendMessage(text) {
	const msg = text.trim();
	if (!msg || !currentUser) return;

	const pkt = {
		id:     `${Date.now()}-${Math.random().toString(36).slice(2,5)}`,
		from:   currentUser,
		msg,
		ts:     Date.now(),
		self:   true,
		status: 'sent'
	};

	push(pkt);
	persist();
	stopTyping();

	// 1. Supabase Realtime (cross-device)
	if (realtimeChannel) {
		try {
			await realtimeChannel.send({
				type: 'broadcast',
				event: 'msg',
				payload: { ...pkt, self: false }
			});
			pkt.status = 'delivered';
			syncStatus(pkt.id, 'delivered');
		} catch { /* fall through */ }
	}

	// 2. BroadcastChannel (same device cross-tab)
	if (broadcastCh) {
		try { broadcastCh.postMessage({ ...pkt, self: false }); } catch { /* ignore */ }
	}

	// 3. localStorage flash (storage event cross-tab)
	flashStorage({ ...pkt, self: false });

	// 4. BLE relay
	if (bleRelay) {
		try { await bleRelay({ username: currentUser, message: msg }); } catch { /* ignore */ }
	}
}

/** Broadcast typing indicator. */
export function startTyping() {
	if (!realtimeChannel) return;
	clearTimeout(typingTimer);
	realtimeChannel.send({ type: 'broadcast', event: 'typing', payload: { user: currentUser, typing: true } }).catch(() => {});
	typingTimer = setTimeout(stopTyping, 3000);
}

export function stopTyping() {
	clearTimeout(typingTimer);
	if (!realtimeChannel) return;
	realtimeChannel.send({ type: 'broadcast', event: 'typing', payload: { user: currentUser, typing: false } }).catch(() => {});
}

/** Tear down — call on component destroy. */
export function destroyChat() {
	stopTyping();
	try { realtimeChannel?.unsubscribe(); } catch { /* ignore */ }
	try { broadcastCh?.close(); } catch { /* ignore */ }
	realtimeChannel = null;
	broadcastCh     = null;
}

// ── Supabase ───────────────────────────────────────────────────────

function connectSupabase(villageId, username) {
	if (!supabase) return;

	// Each village gets its own private Realtime channel
	realtimeChannel = supabase.channel(`ping-village-${villageId}`, {
		config: { broadcast: { self: false }, presence: { key: username } }
	});

	// Incoming messages
	realtimeChannel.on('broadcast', { event: 'msg' }, ({ payload }) => {
		if (payload.from === currentUser) return; // dedupe
		if (chatState.messages.find(m => m.id === payload.id)) return;
		push({ ...payload, self: false, status: 'delivered' });
		persist();
	});

	// Typing indicators
	realtimeChannel.on('broadcast', { event: 'typing' }, ({ payload }) => {
		if (payload.user === currentUser) return;
		if (payload.typing) {
			if (!chatState.typingUsers.includes(payload.user)) {
				chatState.typingUsers = [...chatState.typingUsers, payload.user];
			}
		} else {
			chatState.typingUsers = chatState.typingUsers.filter(u => u !== payload.user);
		}
		// Auto-clear after 4s in case stop event is missed
		setTimeout(() => {
			chatState.typingUsers = chatState.typingUsers.filter(u => u !== payload.user);
		}, 4000);
	});

	// Presence — track online members
	realtimeChannel
		.on('presence', { event: 'sync' }, () => {
			const state = realtimeChannel.presenceState();
			chatState.onlineCount = Object.keys(state).length;
		})
		.on('presence', { event: 'join' }, () => {
			const state = realtimeChannel.presenceState();
			chatState.onlineCount = Object.keys(state).length;
		})
		.on('presence', { event: 'leave' }, () => {
			const state = realtimeChannel.presenceState();
			chatState.onlineCount = Object.keys(state).length;
		});

	realtimeChannel.subscribe(async (status) => {
		if (status === 'SUBSCRIBED') {
			chatState.connected = true;
			chatState.transport = 'supabase';
			chatState.error     = '';
			await realtimeChannel.track({ username, online_at: new Date().toISOString() });
		} else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
			chatState.connected = false;
			chatState.transport = broadcastCh ? 'broadcast' : 'storage';
			chatState.error     = 'Cloud sync unavailable — using local fallback.';
		} else if (status === 'CLOSED') {
			chatState.connected = false;
		}
	});
}

// ── BroadcastChannel ───────────────────────────────────────────────

function openBroadcastChannel(villageId) {
	if (typeof BroadcastChannel === 'undefined') return;
	try {
		broadcastCh = new BroadcastChannel(`${BC_PREFIX}-${villageId}`);
		broadcastCh.onmessage = ({ data: pkt }) => {
			if (!pkt?.msg) return;
			if (chatState.messages.find(m => m.id === pkt.id)) return;
			push({ ...pkt, self: false });
			persist();
		};
		// Only set transport here if supabase isn't configured
		if (!isSupabaseReady) chatState.transport = 'broadcast';
	} catch { /* ignore */ }
}

// ── localStorage sync ──────────────────────────────────────────────

function listenStorageEvent(villageId) {
	if (typeof window === 'undefined') return;
	window.addEventListener('storage', (e) => {
		if (e.key !== `${STORE_KEY}-flash`) return;
		try {
			const pkt = JSON.parse(e.newValue ?? '');
			if (pkt.from === currentUser) return;
			if (pkt.villageId !== villageId) return;
			if (chatState.messages.find(m => m.id === pkt.id)) return;
			push({ ...pkt, self: false });
		} catch { /* ignore */ }
	});
	if (!isSupabaseReady && !broadcastCh) chatState.transport = 'storage';
}

function flashStorage(pkt) {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(`${STORE_KEY}-flash`, JSON.stringify({ ...pkt, villageId: currentVillage }));
	} catch { /* ignore */ }
}

// ── Helpers ────────────────────────────────────────────────────────

function push(msg) {
	// Keep sorted by timestamp, no dupes
	const exists = chatState.messages.find(m => m.id === msg.id);
	if (exists) return;
	chatState.messages = [...chatState.messages, msg]
		.sort((a, b) => a.ts - b.ts)
		.slice(-MAX_MSGS);
}

function syncStatus(id, status) {
	chatState.messages = chatState.messages.map(m => m.id === id ? { ...m, status } : m);
}

function persist() {
	if (typeof localStorage === 'undefined' || !currentVillage) return;
	try {
		localStorage.setItem(
			`${STORE_KEY}-${currentVillage}`,
			JSON.stringify(chatState.messages.slice(-MAX_MSGS).map(m => ({ ...m, self: false })))
		);
	} catch { /* storage full */ }
}

function loadHistory(villageId) {
	if (typeof localStorage === 'undefined') return;
	try {
		const raw = localStorage.getItem(`${STORE_KEY}-${villageId}`);
		if (!raw) return;
		chatState.messages = JSON.parse(raw).slice(-MAX_MSGS);
	} catch {
		localStorage.removeItem(`${STORE_KEY}-${villageId}`);
	}
}
