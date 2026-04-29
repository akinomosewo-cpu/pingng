<script>
	import { onMount, onDestroy, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { userAuth, logout } from '$lib/auth.svelte.js';
	import { alertStore, addAlert, markAllRead, clearAlerts } from '$lib/alerts.svelte.js';
	import {
		isBluetoothSupported, requestPingDevice,
		sendSOSPacket, sendTextPacket, subscribeMesh,
		getCurrentLocation, dialEmergency
	} from '$lib/bluetooth.js';
	import { setBLERelay, clearBLERelay, receiveBLEMessage } from '$lib/chat.svelte.js';

	// ── UI state ──────────────────────────────────────────────────
	let activeTab         = $state('alerts');
	let sosState          = $state('idle');
	let sosTimer          = $state(3);
	let meshStatus        = $state('offline');
	let connectedDevice   = $state(null);
	let currentLocation   = $state(null);
	let btSupported       = $state(false);
	let showLogoutConfirm = $state(false);
	let callFallback      = $state(false);
	let meshError         = $state('');

	let sosInterval = null;
	let callTimeout = null;

	onMount(async () => {
		if (!userAuth.isVerified) { goto('/'); return; }
		btSupported = isBluetoothSupported();
		currentLocation = await getCurrentLocation();
		// Init web chat — works immediately, no Bluetooth needed
		initChat(userAuth.villageId ?? 'default');
	});

	onDestroy(() => {
		clearInterval(sosInterval);
		clearTimeout(callTimeout);
		destroyChat();
	});

	// Auto-scroll chat to bottom when new messages arrive
	$effect(() => {
		if (chatState.messages.length && chatBottom) {
			tick().then(() => chatBottom?.scrollIntoView({ behavior: 'smooth' }));
		}
	});

	// ── SOS + Emergency Call ──────────────────────────────────────
	function armSOS() {
		if (sosState !== 'idle') return;
		sosState = 'arming';
		sosTimer = 3;
		sosInterval = setInterval(() => {
			sosTimer -= 1;
			if (sosTimer <= 0) {
				clearInterval(sosInterval);
				fireSOS();
			}
		}, 1000);
	}

	function cancelSOS() {
		clearInterval(sosInterval);
		clearTimeout(callTimeout);
		sosState = 'idle';
		sosTimer = 3;
		callFallback = false;
	}

	async function fireSOS() {
		sosState = 'calling';
		callFallback = false;

		// 1. Log alert locally immediately
		const loc = currentLocation || await getCurrentLocation();
		addAlert({
			type: 'SOS',
			from: userAuth.username + ' (YOU)',
			msg: '🚨 SOS — Emergency services being contacted.',
			lat: loc?.lat ?? null,
			lng: loc?.lng ?? null,
			ts: Date.now()
		});

		// 2. Vibrate
		if (typeof navigator !== 'undefined' && navigator.vibrate) {
			navigator.vibrate([300, 100, 300, 100, 600]);
		}

		// 3. DIAL 199 immediately — tel: works with zero internet
		dialEmergency();

		// 4. Send over BLE mesh if connected
		if (connectedDevice) {
			await sendSOSPacket(connectedDevice, {
				username: userAuth.username,
				lat: loc?.lat ?? null,
				lng: loc?.lng ?? null,
				message: 'EMERGENCY — SOS activated.'
			});
		}

		// 5. Show 112 fallback after 4 s in case 199 didn't connect
		callTimeout = setTimeout(() => { callFallback = true; }, 4000);

		sosState = 'sent';
		setTimeout(() => {
			sosState = 'idle';
			callFallback = false;
		}, 15000);
	}

	// ── Bluetooth mesh ────────────────────────────────────────────
	async function connectMesh() {
		if (!btSupported) return;
		meshStatus = 'scanning';
		meshError  = '';
		const device = await requestPingDevice();
		if (!device) {
			meshStatus = 'offline';
			meshError  = 'No device selected or Bluetooth unavailable.';
			return;
		}
		connectedDevice = device;
		meshStatus      = 'connected';

		// Subscribe to incoming mesh alerts
		const ok = await subscribeMesh(device, (pkt) => {
			if (pkt.type === 'DISCONNECTED') {
				meshStatus      = 'offline';
				connectedDevice = null;
				clearBLERelay();
				addAlert({ type: 'MSG', from: 'System', msg: '⚠ Mesh node disconnected.', lat: null, lng: null, ts: Date.now() });
				return;
			}
			// Route SOS to alerts, MSG to chat
			if (pkt.type === 'SOS') {
				addAlert({
					type: 'SOS', from: pkt.from ?? 'Mesh',
					msg: pkt.msg ?? '', lat: pkt.lat ?? null, lng: pkt.lng ?? null,
					ts: pkt.ts ?? Date.now()
				});
			} else {
				receiveBLEMessage(pkt);
			}
		});

		// Wire BLE relay into chat
		setBLERelay((payload) => sendTextPacket(device, { username: payload.username, message: payload.message }));

		addAlert({
			type: 'MSG', from: 'System',
			msg: ok
				? `✓ Mesh connected: ${device.name ?? 'device'}. Chat relaying over BLE.`
				: `⚠ Connected to ${device.name ?? 'device'} but BLE notifications unavailable.`,
			lat: null, lng: null, ts: Date.now()
		});
	}

	function disconnectMesh() {
		try { connectedDevice?.gatt?.disconnect(); } catch { /* ignore */ }
		connectedDevice = null;
		meshStatus      = 'offline';
		clearBLERelay();
	}

	// ── Chat ──────────────────────────────────────────────────────
	async function sendChat() {
		const msg = chatMessage.trim();
		if (!msg) return;
		chatMessage = '';
		await sendMessage({
			username: userAuth.username,
			villageId: userAuth.villageId ?? 'default',
			msg
		});
	}

	function timeAgo(ts) {
		const d = Date.now() - ts;
		if (d < 60000)   return 'just now';
		if (d < 3600000) return `${Math.floor(d/60000)}m ago`;
		return `${Math.floor(d/3600000)}h ago`;
	}
</script>

<svelte:head><title>P.I.N.G. – Dashboard</title></svelte:head>

<div class="app">

	<!-- ── Top bar ────────────────────────────────────────────── -->
	<header class="topbar">
		<div class="tl">
			<span class="logo">P.I.N.G.</span>
			<div class="vinfo">
				<span class="vname">{userAuth.villageDisplayName || userAuth.villageId || '—'}</span>
				<span class="vrole">{userAuth.role}</span>
			</div>
		</div>
		<div class="tr">
			<div class="mesh-pill {meshStatus}">
				<span class="mpip"></span>
				<span>{meshStatus === 'connected' ? 'Mesh ON' : meshStatus === 'scanning' ? 'Scanning…' : 'No Mesh'}</span>
			</div>
			{#if alertStore.unreadCount > 0}
				<button class="notif" onclick={markAllRead}>{alertStore.unreadCount}</button>
			{/if}
			<button class="icon-btn" onclick={() => showLogoutConfirm = true} aria-label="Logout">⏻</button>
		</div>
	</header>

	<!-- ── SOS ────────────────────────────────────────────────── -->
	<section class="sos-zone">
		<div class="sos-ring {sosState}">
			{#if sosState === 'idle'}
				<button class="sos-btn" onmousedown={armSOS} ontouchstart={armSOS}>
					<span class="sos-ico">🚨</span>
					<span class="sos-lbl">HOLD FOR SOS</span>
				</button>
			{:else if sosState === 'arming'}
				<button class="sos-btn arming" onclick={cancelSOS}>
					<span class="sos-count">{sosTimer}</span>
					<span class="sos-lbl">TAP TO CANCEL</span>
				</button>
			{:else if sosState === 'calling'}
				<div class="sos-btn sent">
					<span class="sos-ico">📞</span>
					<span class="sos-lbl">DIALLING 199…</span>
				</div>
			{:else if sosState === 'sent'}
				<div class="sos-btn sent">
					<span class="sos-ico">✓</span>
					<span class="sos-lbl">SOS SENT</span>
				</div>
			{/if}
		</div>

		<!-- Emergency call fallback buttons -->
		{#if sosState === 'sent' || sosState === 'calling'}
			<div class="call-row">
				<a class="call-btn primary" href="tel:199">📞 Call 199</a>
				<a class="call-btn secondary" href="tel:112">📞 Call 112</a>
			</div>
			<p class="call-note">Tap a number to call · Works without data</p>
		{/if}

		{#if currentLocation}
			<p class="loc-tag">📍 {currentLocation.lat.toFixed(4)}, {currentLocation.lng.toFixed(4)}</p>
		{:else}
			<p class="loc-tag dim">📍 Location unavailable</p>
		{/if}
	</section>

	<!-- ── Tabs ───────────────────────────────────────────────── -->
	<nav class="tabs">
		{#each [['alerts','🔔','Alerts'],['mesh','📡','Mesh'],['chat','💬','Chat'],['settings','⚙️','Settings']] as [id,ico,lbl]}
			<button class="tab {activeTab === id ? 'active' : ''}"
				onclick={() => { if (id === 'chat') { goto('/chat'); return; } activeTab = id; if (id === 'alerts') markAllRead(); }}>
				<span>{ico}</span><span>{lbl}</span>
				{#if id === 'alerts' && alertStore.unreadCount > 0}
					<span class="tbadge">{alertStore.unreadCount}</span>
				{/if}
			</button>
		{/each}
	</nav>

	<!-- ── Tab content ────────────────────────────────────────── -->
	<main class="content">

		<!-- ALERTS -->
		{#if activeTab === 'alerts'}
			<div class="panel-head">
				<h2>Community Alerts</h2>
				{#if alertStore.alerts.length > 0}
					<button class="sm-btn" onclick={clearAlerts}>Clear all</button>
				{/if}
			</div>
			{#if alertStore.alerts.length === 0}
				<div class="empty">🟢<p>All clear — no active alerts.</p></div>
			{:else}
				{#each alertStore.alerts as a (a.id)}
					<div class="alert-card {a.type} {a.read ? '' : 'unread'}">
						<div class="arow">
							<span class="abadge {a.type}">{a.type}</span>
							<span class="afrom">{a.from}</span>
							<span class="atime">{timeAgo(a.ts)}</span>
						</div>
						<p class="amsg">{a.msg}</p>
						{#if a.lat && a.lng}
							<a class="acoords" href="https://maps.google.com/?q={a.lat},{a.lng}" target="_blank" rel="noopener">
								📍 {a.lat.toFixed(4)}, {a.lng.toFixed(4)} →
							</a>
						{/if}
					</div>
				{/each}
			{/if}

		<!-- MESH -->
		{:else if activeTab === 'mesh'}
			<div class="panel-head"><h2>Bluetooth Mesh</h2></div>

			{#if !btSupported}
				<div class="warn-card">
					⚠️ Web Bluetooth not available.<br/>
					Use <strong>Chrome on Android</strong> or <strong>Bluefy</strong> on iPhone.
				</div>
			{:else}
				<div class="mesh-card {meshStatus}">
					<span class="mico">{meshStatus === 'connected' ? '📡' : meshStatus === 'scanning' ? '🔍' : '📴'}</span>
					<div>
						<strong>
							{meshStatus === 'connected' ? `Connected: ${connectedDevice?.name ?? 'device'}` :
							 meshStatus === 'scanning'  ? 'Scanning for nodes…' : 'No mesh connection'}
						</strong>
						<small>
							{meshStatus === 'connected' ? 'Receiving mesh alerts · SOS will broadcast' :
							 'SOS stored locally until connected'}
						</small>
					</div>
				</div>

				{#if meshError}<p class="err-msg">⚠ {meshError}</p>{/if}

				{#if meshStatus !== 'connected'}
					<button class="btn-sec full" onclick={connectMesh} disabled={meshStatus === 'scanning'}>
						{meshStatus === 'scanning' ? '🔍 Scanning…' : '📡 Connect to Mesh Node'}
					</button>
				{:else}
					<button class="btn-danger full" onclick={disconnectMesh}>Disconnect</button>
				{/if}

				<div class="mesh-info">
					<h3>How mesh works</h3>
					<p>Your phone connects to a P.I.N.G. Node (ESP32) via Bluetooth. Nodes relay SOS signals across the village — no internet needed. Range: ~100m per hop.</p>
					<div class="mesh-chain">
						<span class="mnode you">📱 You</span>
						<span class="marrow">→ BLE →</span>
						<span class="mnode">📡 Node</span>
						<span class="marrow">→ LoRa →</span>
						<span class="mnode">📡 Node</span>
						<span class="marrow">→ BLE →</span>
						<span class="mnode guard">🛡 Vanguard</span>
					</div>
				</div>
			{/if}

		<!-- CHAT — dedicated full-screen page -->
		{:else if activeTab === 'chat'}
			<div class="chat-launcher">
				<div class="chat-preview-icon">💬</div>
				<h2>Community Chat</h2>
				<p>Real-time · Cross-device · Offline-ready</p>
				<button class="btn-primary-big" onclick={() => goto('/chat')}>
					Open Chat →
				</button>
				<div class="chat-features">
					<div class="cfeat">🌐 Live across devices (Supabase)</div>
					<div class="cfeat">📶 Same-device tabs (BroadcastChannel)</div>
					<div class="cfeat">📡 Bluetooth mesh relay</div>
					<div class="cfeat">💾 Offline message history</div>
					<div class="cfeat">⌨️ Typing indicators</div>
					<div class="cfeat">✓✓ Delivery status</div>
				</div>
			</div>

		<!-- SETTINGS -->
		{:else if activeTab === 'settings'}
			<div class="panel-head"><h2>Settings</h2></div>

			<div class="scard">
				<h3>Identity</h3>
				<div class="srow"><span>Name</span><span>{userAuth.username}</span></div>
				<div class="srow"><span>Role</span><span class="cap">{userAuth.role}</span></div>
				<div class="srow"><span>Village</span><span>{userAuth.villageDisplayName || userAuth.villageId}</span></div>
				<div class="srow"><span>Key</span><span>{userAuth.villageKey}</span></div>
			</div>

			<div class="scard">
				<h3>Device status</h3>
				<div class="srow"><span>Bluetooth</span><span class="{btSupported ? 'ok' : 'no'}">{btSupported ? '✓ Supported' : '✗ Not supported'}</span></div>
				<div class="srow"><span>Location</span><span class="{currentLocation ? 'ok' : 'no'}">{currentLocation ? '✓ Available' : '✗ Unavailable'}</span></div>
				<div class="srow"><span>Mesh</span><span class="{meshStatus === 'connected' ? 'ok' : 'no'}">{meshStatus === 'connected' ? '✓ Connected' : '✗ Offline'}</span></div>
				<div class="srow"><span>Offline mode</span><span class="ok">✓ Active (PWA cached)</span></div>
			</div>

			<div class="scard">
				<h3>Emergency numbers</h3>
				<div class="srow"><a href="tel:199" class="call-link">📞 199 — Nigeria Emergency</a></div>
				<div class="srow"><a href="tel:112" class="call-link">📞 112 — GSM Universal</a></div>
			</div>

			<div class="scard">
				<h3>Data</h3>
				<button class="btn-sec full" onclick={clearAlerts}>Clear all alerts</button>
			</div>

			<button class="btn-danger full mt" onclick={() => showLogoutConfirm = true}>⏻ Leave Network</button>
		{/if}

	</main>
</div>

<!-- Logout modal -->
{#if showLogoutConfirm}
	<div class="overlay" role="button" tabindex="0"
		onclick={() => showLogoutConfirm = false}
		onkeydown={(e) => e.key === 'Escape' && (showLogoutConfirm = false)}>
		<div class="modal" role="dialog" aria-modal="true" tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={(e) => e.stopPropagation()}>
			<h3>Leave Network?</h3>
			<p>You'll need your Village Key to rejoin.</p>
			<div class="mbtns">
				<button class="btn-sec" onclick={() => showLogoutConfirm = false}>Cancel</button>
				<button class="btn-danger" onclick={() => { logout(); goto('/'); }}>Leave</button>
			</div>
		</div>
	</div>
{/if}

<style>
.app { display:flex; flex-direction:column; min-height:100dvh; background:var(--bg-primary); }

/* Topbar */
.topbar { display:flex; align-items:center; justify-content:space-between; padding:.6rem 1rem; background:var(--bg-secondary); border-bottom:1px solid var(--border); position:sticky; top:0; z-index:100; }
.tl { display:flex; align-items:center; gap:.6rem; }
.tr { display:flex; align-items:center; gap:.45rem; }
.logo { font-family:var(--font-display); font-weight:800; font-size:1.05rem; color:var(--red); letter-spacing:.15em; }
.vinfo { display:flex; flex-direction:column; }
.vname { font-size:.68rem; color:var(--text-primary); font-weight:600; }
.vrole { font-size:.6rem; color:var(--text-muted); text-transform:capitalize; }
.mesh-pill { display:flex; align-items:center; gap:.3rem; font-size:.65rem; padding:3px 8px; border-radius:20px; border:1px solid var(--border); background:var(--bg-card); color:var(--text-secondary); }
.mpip { width:6px; height:6px; border-radius:50%; background:var(--text-muted); }
.mesh-pill.connected { border-color:rgba(0,230,118,.3); color:var(--green); }
.mesh-pill.connected .mpip { background:var(--green); animation:blink 1.5s infinite; }
.mesh-pill.scanning .mpip { background:var(--amber); animation:blink .8s infinite; }
@keyframes blink { 0%,100%{opacity:1} 50%{opacity:.3} }
.notif { background:var(--red); color:#fff; border:none; border-radius:20px; padding:2px 7px; font-size:.68rem; font-weight:700; cursor:pointer; }
.icon-btn { background:none; border:none; color:var(--text-secondary); font-size:1rem; cursor:pointer; padding:4px; }
.icon-btn:hover { color:var(--text-primary); }

/* SOS zone */
.sos-zone { display:flex; flex-direction:column; align-items:center; padding:1.25rem 1rem .75rem; background:var(--bg-secondary); border-bottom:1px solid var(--border); gap:.5rem; }
.sos-ring { width:155px; height:155px; border-radius:50%; border:2px solid rgba(255,45,45,.15); display:flex; align-items:center; justify-content:center; }
.sos-ring.arming { border-color:rgba(245,166,35,.6); animation:pulse-a .8s infinite; }
.sos-ring.calling,.sos-ring.sent { border-color:rgba(255,45,45,.7); animation:pulse-r .6s infinite; }
@keyframes pulse-a { 0%,100%{box-shadow:0 0 0 0 rgba(245,166,35,.3)} 50%{box-shadow:0 0 0 18px transparent} }
@keyframes pulse-r { 0%,100%{box-shadow:0 0 0 0 rgba(255,45,45,.4)} 50%{box-shadow:0 0 0 22px transparent} }
.sos-btn { width:128px; height:128px; border-radius:50%; background:var(--red); border:none; display:flex; flex-direction:column; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 0 28px var(--red-glow); gap:3px; user-select:none; -webkit-user-select:none; -webkit-tap-highlight-color:transparent; }
.sos-btn:active { transform:scale(.95); }
.sos-btn.arming { background:var(--amber); box-shadow:0 0 28px var(--amber-glow); }
.sos-btn.sent { background:#27ae60; box-shadow:0 0 28px var(--green-glow); cursor:default; }
.sos-ico { font-size:1.7rem; }
.sos-lbl { font-family:var(--font-display); font-size:.58rem; font-weight:700; color:#fff; letter-spacing:.1em; }
.sos-count { font-family:var(--font-display); font-size:2.4rem; font-weight:800; color:#fff; line-height:1; }

/* Call buttons */
.call-row { display:flex; gap:.5rem; margin-top:.2rem; }
.call-btn { padding:.5rem 1rem; border-radius:10px; font-family:var(--font-display); font-size:.82rem; font-weight:700; text-decoration:none; cursor:pointer; border:none; }
.call-btn.primary { background:var(--green); color:#000; box-shadow:0 0 12px var(--green-glow); }
.call-btn.secondary { background:var(--bg-hover); color:var(--text-primary); border:1px solid var(--border); }
.call-note { font-size:.62rem; color:var(--text-muted); margin:0; }

.loc-tag { font-size:.65rem; color:var(--text-muted); margin:0; }
.loc-tag.dim { color:var(--text-muted); opacity:.5; }

/* Tabs */
.tabs { display:flex; background:var(--bg-secondary); border-bottom:1px solid var(--border); position:sticky; top:49px; z-index:90; }
.tab { flex:1; background:none; border:none; border-bottom:2px solid transparent; padding:.65rem .2rem; display:flex; flex-direction:column; align-items:center; gap:2px; font-family:var(--font-display); font-size:.6rem; color:var(--text-muted); cursor:pointer; position:relative; transition:color .15s,border-color .15s; }
.tab:hover { color:var(--text-secondary); }
.tab.active { color:var(--red); border-bottom-color:var(--red); }
.tbadge { position:absolute; top:5px; right:calc(50% - 18px); background:var(--red); color:#fff; border-radius:10px; font-size:.52rem; padding:1px 5px; font-weight:700; }

/* Content */
.content { flex:1; overflow-y:auto; padding:1rem; display:flex; flex-direction:column; gap:.65rem; }
.panel-head { display:flex; align-items:center; justify-content:space-between; }
.panel-head h2 { font-family:var(--font-display); font-size:.95rem; font-weight:700; color:var(--text-primary); margin:0; }

/* Alerts */
.empty { text-align:center; padding:2.5rem 1rem; color:var(--text-muted); font-size:.82rem; display:flex; flex-direction:column; align-items:center; gap:.5rem; }
.empty span { font-size:1.8rem; }
.alert-card { background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius); padding:.7rem; }
.alert-card.SOS { border-left:3px solid var(--red); }
.alert-card.MSG { border-left:3px solid var(--blue); }
.alert-card.unread { background:var(--bg-hover); }
.arow { display:flex; align-items:center; gap:.45rem; margin-bottom:.3rem; flex-wrap:wrap; }
.abadge { font-size:.58rem; font-weight:700; padding:2px 6px; border-radius:4px; }
.abadge.SOS { background:rgba(255,45,45,.2); color:var(--red); }
.abadge.MSG { background:rgba(41,182,246,.2); color:var(--blue); }
.afrom { font-size:.72rem; color:var(--text-primary); font-weight:600; flex:1; }
.atime { font-size:.62rem; color:var(--text-muted); }
.amsg { font-size:.76rem; color:var(--text-secondary); line-height:1.5; margin:0; }
.acoords { display:inline-block; margin-top:.3rem; font-size:.65rem; color:var(--blue); text-decoration:none; }

/* Mesh */
.warn-card { background:rgba(245,166,35,.1); border:1px solid rgba(245,166,35,.3); border-radius:var(--radius); padding:.9rem; font-size:.78rem; color:var(--amber); line-height:1.6; }
.mesh-card { background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius); padding:.9rem; display:flex; align-items:center; gap:.8rem; }
.mesh-card.connected { border-color:rgba(0,230,118,.3); }
.mico { font-size:1.4rem; flex-shrink:0; }
.mesh-card strong { font-size:.82rem; color:var(--text-primary); display:block; }
.mesh-card small { font-size:.68rem; color:var(--text-secondary); }
.err-msg { font-size:.72rem; color:var(--red); margin:0; }
.mesh-info { background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius); padding:.9rem; margin-top:.5rem; }
.mesh-info h3 { font-family:var(--font-display); font-size:.8rem; font-weight:700; color:var(--text-primary); margin:0 0 .4rem; }
.mesh-info p { font-size:.75rem; color:var(--text-secondary); line-height:1.6; margin:0 0 .75rem; }
.mesh-chain { display:flex; align-items:center; flex-wrap:wrap; gap:.35rem; font-size:.68rem; }
.mnode { background:var(--bg-hover); padding:3px 8px; border-radius:4px; color:var(--text-primary); }
.mnode.you { border:1px solid var(--red); }
.mnode.guard { border:1px solid var(--green); }
.marrow { color:var(--text-muted); }

/* Chat */
.transport-badge { font-size:.62rem; padding:2px 8px; border-radius:12px; font-family:var(--font-body); }
.transport-badge.broadcast { background:rgba(41,182,246,.15); color:var(--blue); border:1px solid rgba(41,182,246,.3); }
.transport-badge.bluetooth { background:rgba(0,230,118,.12); color:var(--green); border:1px solid rgba(0,230,118,.25); }
.transport-badge.storage   { background:rgba(245,166,35,.12); color:var(--amber); border:1px solid rgba(245,166,35,.25); }
.transport-badge.none      { background:var(--bg-hover); color:var(--text-muted); border:1px solid var(--border); }
.chat-info { font-size:.68rem; color:var(--text-muted); margin:-0.2rem 0 .35rem; }
.chatlog { flex:1; min-height:180px; max-height:320px; overflow-y:auto; display:flex; flex-direction:column; gap:.5rem; padding-bottom:.5rem; }
.bubble { max-width:82%; padding:.55rem .8rem; border-radius:var(--radius); display:flex; flex-direction:column; gap:2px; }
.bubble.self { align-self:flex-end; background:rgba(255,45,45,.12); border:1px solid rgba(255,45,45,.18); }
.bubble.other { align-self:flex-start; background:var(--bg-card); border:1px solid var(--border); }
.bfrom { font-size:.62rem; color:var(--text-muted); }
.btxt { font-size:.8rem; color:var(--text-primary); line-height:1.5; margin:0; }
.btime { font-size:.6rem; color:var(--text-muted); align-self:flex-end; }
.chat-bar { display:flex; gap:.45rem; padding-top:.65rem; border-top:1px solid var(--border); margin-top:.5rem; }
.chat-bar input { flex:1; background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius); padding:.6rem .8rem; color:var(--text-primary); font-family:var(--font-body); font-size:.84rem; outline:none; }
.chat-bar input:focus { border-color:var(--border-focus); }
.send-btn { background:var(--red); color:#fff; border:none; border-radius:var(--radius); padding:.6rem .9rem; font-family:var(--font-display); font-size:.78rem; font-weight:700; cursor:pointer; }
.send-btn:disabled { opacity:.4; cursor:not-allowed; }

/* Settings */
.scard { background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius); padding:.9rem; }
.scard h3 { font-family:var(--font-display); font-size:.72rem; font-weight:700; color:var(--text-secondary); text-transform:uppercase; letter-spacing:.08em; margin:0 0 .65rem; }
.srow { display:flex; justify-content:space-between; align-items:center; padding:.35rem 0; border-bottom:1px solid var(--border); font-size:.78rem; }
.srow:last-child { border-bottom:none; }
.srow span:first-child { color:var(--text-secondary); }
.srow span:last-child { color:var(--text-primary); font-weight:500; }
.cap { text-transform:capitalize; }
.ok { color:var(--green) !important; }
.no { color:var(--red) !important; }
.call-link { color:var(--blue); text-decoration:none; font-size:.8rem; }
.call-link:hover { text-decoration:underline; }
.mt { margin-top:.25rem; }

/* Chat launcher */
.chat-launcher { display:flex; flex-direction:column; align-items:center; text-align:center; gap:.75rem; padding:2rem 1rem; }
.chat-preview-icon { font-size:3rem; }
.chat-launcher h2 { font-family:var(--font-display); font-size:1.3rem; font-weight:700; color:var(--text-primary); margin:0; }
.chat-launcher p { font-size:.78rem; color:var(--text-muted); margin:0; }
.btn-primary-big { background:var(--red); color:#fff; border:none; border-radius:12px; padding:.85rem 2.5rem; font-family:var(--font-display); font-size:1rem; font-weight:700; cursor:pointer; box-shadow:0 0 20px var(--red-glow); transition:background .15s,transform .08s; letter-spacing:.03em; }
.btn-primary-big:hover { background:var(--red-dim); }
.btn-primary-big:active { transform:scale(.97); }
.chat-features { display:grid; grid-template-columns:1fr 1fr; gap:.4rem .75rem; text-align:left; width:100%; max-width:280px; margin-top:.25rem; }
.cfeat { font-size:.7rem; color:var(--text-secondary); }

/* Buttons */
.btn-sec { background:var(--bg-hover); color:var(--text-primary); border:1px solid var(--border); border-radius:var(--radius); padding:.65rem .9rem; font-family:var(--font-display); font-size:.82rem; font-weight:600; cursor:pointer; transition:background .15s; }
.btn-sec:hover { background:var(--bg-card); }
.btn-sec:disabled { opacity:.4; cursor:not-allowed; }
.btn-danger { background:rgba(255,45,45,.1); color:var(--red); border:1px solid rgba(255,45,45,.25); border-radius:var(--radius); padding:.65rem .9rem; font-family:var(--font-display); font-size:.82rem; font-weight:700; cursor:pointer; transition:background .15s; }
.btn-danger:hover { background:rgba(255,45,45,.2); }
.sm-btn { background:none; border:1px solid var(--border); border-radius:var(--radius); padding:3px 10px; color:var(--text-muted); font-family:var(--font-body); font-size:.7rem; cursor:pointer; }
.sm-btn:hover { color:var(--text-primary); }
.full { width:100%; }

/* Modal */
.overlay { position:fixed; inset:0; background:rgba(0,0,0,.75); display:flex; align-items:center; justify-content:center; z-index:999; padding:1rem; }
.modal { background:var(--bg-card); border:1px solid var(--border); border-radius:var(--radius-lg); padding:1.5rem; width:100%; max-width:300px; }
.modal h3 { font-family:var(--font-display); font-size:1.05rem; font-weight:700; margin:0 0 .4rem; color:var(--text-primary); }
.modal p { font-size:.78rem; color:var(--text-secondary); margin:0 0 1.1rem; }
.mbtns { display:flex; gap:.6rem; }
.mbtns button { flex:1; }
</style>
