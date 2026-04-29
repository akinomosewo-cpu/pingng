<script>
	import { onMount, onDestroy, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { userAuth } from '$lib/auth.svelte.js';
	import { isSupabaseReady } from '$lib/supabase.js';
	import {
		chatState, initChat, destroyChat,
		sendMessage, startTyping, stopTyping
	} from '$lib/chat.svelte.js';

	let inputEl    = null;
	let logEl      = null;
	let text       = $state('');
	let sending    = $state(false);

	onMount(async () => {
		if (!userAuth.isVerified) { goto('/'); return; }
		initChat({ villageId: userAuth.villageId ?? 'default', username: userAuth.username });
		await tick();
		scrollBottom('instant');
	});

	onDestroy(destroyChat);

	// Auto-scroll when new messages arrive
	$effect(() => {
		if (chatState.messages.length) tick().then(() => scrollBottom('smooth'));
	});

	function scrollBottom(behavior = 'smooth') {
		logEl?.scrollTo({ top: logEl.scrollHeight, behavior });
	}

	async function submit() {
		const msg = text.trim();
		if (!msg || sending) return;
		sending = true;
		text = '';
		await sendMessage(msg);
		sending = false;
		inputEl?.focus();
	}

	function onKey(e) {
		if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); return; }
		startTyping();
	}

	function fmt(ts) {
		const d = new Date(ts);
		return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	function ago(ts) {
		const s = Math.floor((Date.now() - ts) / 1000);
		if (s < 60)   return 'just now';
		if (s < 3600) return `${Math.floor(s/60)}m ago`;
		return fmt(ts);
	}

	// Group consecutive messages from the same sender
	const groups = $derived(() => {
		const out = [];
		for (const m of chatState.messages) {
			const last = out[out.length - 1];
			if (last && last.from === m.from && m.ts - last.msgs[last.msgs.length-1].ts < 90000) {
				last.msgs.push(m);
			} else {
				out.push({ from: m.from, self: m.self, msgs: [m] });
			}
		}
		return out;
	});

	const transportLabel = $derived(() => ({
		supabase:  { icon: '🌐', text: 'Live · cross-device',  cls: 'live'    },
		bluetooth: { icon: '📡', text: 'BLE mesh',              cls: 'ble'     },
		broadcast: { icon: '📶', text: 'Local tabs',            cls: 'local'   },
		storage:   { icon: '💾', text: 'Offline',               cls: 'offline' },
		none:      { icon: '⏳', text: 'Connecting…',           cls: 'none'    }
	}[chatState.transport] ?? { icon: '⏳', text: '…', cls: 'none' }));
</script>

<svelte:head><title>P.I.N.G. – Chat</title></svelte:head>

<div class="page">

	<!-- ── Top bar ─────────────────────────────────────────────── -->
	<header class="topbar">
		<button class="back" onclick={() => goto('/dashboard')} aria-label="Back">
			<svg width="20" height="20" viewBox="0 0 20 20" fill="none">
				<path d="M12 4l-6 6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
			</svg>
		</button>

		<div class="head-mid">
			<span class="head-title">Community Chat</span>
			<span class="head-village">{userAuth.villageDisplayName || userAuth.villageId}</span>
		</div>

		<div class="head-right">
			{#if chatState.onlineCount > 0}
				<span class="online-pill">
					<span class="green-dot"></span>
					{chatState.onlineCount} online
				</span>
			{/if}
			<span class="transport-pill {transportLabel().cls}">
				{transportLabel().icon} {transportLabel().text}
			</span>
		</div>
	</header>

	<!-- ── Setup banner (shown when Supabase not configured) ───── -->
	{#if !isSupabaseReady}
		<div class="setup-banner">
			<strong>⚡ Enable cross-device chat:</strong>
			Add your Supabase keys to <code>.env</code> — see <code>SETUP.md</code>
			<span class="setup-note">· Currently working in local-tab mode</span>
		</div>
	{/if}

	<!-- ── Error banner ─────────────────────────────────────────── -->
	{#if chatState.error}
		<div class="err-banner">{chatState.error}</div>
	{/if}

	<!-- ── Message log ──────────────────────────────────────────── -->
	<div class="log" bind:this={logEl}>
		{#if chatState.messages.length === 0}
			<div class="empty">
				<div class="empty-ico">💬</div>
				<p>No messages yet.</p>
				<p class="empty-sub">You're the first one here — say hello.</p>
			</div>
		{:else}
			<!-- Date divider for first message -->
			<div class="date-divider">
				{new Date(chatState.messages[0].ts).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })}
			</div>

			{#each groups() as group}
				<div class="group {group.self ? 'self' : 'other'}">
					{#if !group.self}
						<div class="avatar">{group.from[0]?.toUpperCase()}</div>
					{/if}
					<div class="bubble-col">
						{#if !group.self}
							<span class="sender">{group.from}</span>
						{/if}
						{#each group.msgs as m, i}
							<div class="bubble {group.self ? 'self' : 'other'} {i === group.msgs.length-1 ? 'last' : ''}">
								<p class="btext">{m.msg}</p>
								{#if i === group.msgs.length - 1}
									<div class="bmeta">
										<span class="btime">{fmt(m.ts)}</span>
										{#if group.self}
											<span class="bstatus">
												{m.status === 'delivered' ? '✓✓' : '✓'}
											</span>
										{/if}
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</div>
			{/each}

			<!-- Typing indicator -->
			{#if chatState.typingUsers.length > 0}
				<div class="group other">
					<div class="avatar typing-avatar">···</div>
					<div class="bubble-col">
						<div class="bubble other typing-bubble">
							<span class="typing-dot"></span>
							<span class="typing-dot"></span>
							<span class="typing-dot"></span>
						</div>
						<span class="sender">{chatState.typingUsers.join(', ')} typing…</span>
					</div>
				</div>
			{/if}
		{/if}
		<div class="scroll-anchor"></div>
	</div>

	<!-- ── Input ────────────────────────────────────────────────── -->
	<form class="composer" onsubmit={(e) => { e.preventDefault(); submit(); }}>
		<textarea
			bind:this={inputEl}
			bind:value={text}
			onkeydown={onKey}
			onblur={stopTyping}
			placeholder="Message your community…"
			rows="1"
			maxlength="500"
			class="composer-input"
		></textarea>
		<button class="send-btn" type="submit" disabled={!text.trim() || sending} aria-label="Send">
			<svg width="20" height="20" viewBox="0 0 20 20" fill="none">
				<path d="M2 10l16-8-8 16V10H2z" fill="currentColor"/>
			</svg>
		</button>
	</form>

</div>

<style>
	/* ── Layout ──────────────────────────────────────────────────── */
	.page {
		display: flex;
		flex-direction: column;
		height: 100dvh;
		background: var(--bg-primary);
		overflow: hidden;
	}

	/* ── Top bar ─────────────────────────────────────────────────── */
	.topbar {
		display: flex;
		align-items: center;
		gap: .6rem;
		padding: .6rem .9rem;
		background: var(--bg-secondary);
		border-bottom: 1px solid var(--border);
		flex-shrink: 0;
	}

	.back {
		background: none;
		border: none;
		color: var(--text-secondary);
		cursor: pointer;
		padding: 4px;
		display: flex;
		align-items: center;
		border-radius: 6px;
		flex-shrink: 0;
	}
	.back:hover { background: var(--bg-hover); color: var(--text-primary); }

	.head-mid {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}
	.head-title {
		font-family: var(--font-display);
		font-size: .9rem;
		font-weight: 700;
		color: var(--text-primary);
	}
	.head-village {
		font-size: .62rem;
		color: var(--text-muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.head-right {
		display: flex;
		align-items: center;
		gap: .4rem;
		flex-shrink: 0;
	}

	.online-pill {
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: .62rem;
		color: var(--green);
		background: rgba(0,230,118,.1);
		border: 1px solid rgba(0,230,118,.2);
		border-radius: 20px;
		padding: 2px 7px;
	}
	.green-dot {
		width: 5px; height: 5px;
		border-radius: 50%;
		background: var(--green);
		animation: blink 1.5s infinite;
	}

	.transport-pill {
		font-size: .58rem;
		padding: 2px 7px;
		border-radius: 20px;
		border: 1px solid var(--border);
		background: var(--bg-card);
		color: var(--text-muted);
		white-space: nowrap;
	}
	.transport-pill.live    { color: var(--blue);  border-color: rgba(41,182,246,.3); background: rgba(41,182,246,.08); }
	.transport-pill.ble     { color: var(--green); border-color: rgba(0,230,118,.3);  background: rgba(0,230,118,.08); }
	.transport-pill.local   { color: var(--amber); border-color: rgba(245,166,35,.3); background: rgba(245,166,35,.08); }
	.transport-pill.offline { color: var(--text-muted); }

	/* ── Banners ─────────────────────────────────────────────────── */
	.setup-banner {
		background: rgba(41,182,246,.08);
		border-bottom: 1px solid rgba(41,182,246,.2);
		padding: .55rem 1rem;
		font-size: .7rem;
		color: var(--blue);
		flex-shrink: 0;
	}
	.setup-banner code {
		background: rgba(41,182,246,.15);
		border-radius: 3px;
		padding: 1px 4px;
		font-size: .68rem;
	}
	.setup-note { color: var(--text-muted); margin-left: .3rem; }

	.err-banner {
		background: rgba(255,45,45,.08);
		border-bottom: 1px solid rgba(255,45,45,.2);
		padding: .45rem 1rem;
		font-size: .7rem;
		color: var(--red);
		flex-shrink: 0;
	}

	/* ── Message log ─────────────────────────────────────────────── */
	.log {
		flex: 1;
		overflow-y: auto;
		padding: .75rem .85rem 1rem;
		display: flex;
		flex-direction: column;
		gap: .15rem;
		scroll-behavior: smooth;
	}

	/* Empty state */
	.empty {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: .4rem;
		color: var(--text-muted);
		padding: 2rem;
		font-size: .82rem;
	}
	.empty-ico { font-size: 2.5rem; margin-bottom: .25rem; }
	.empty-sub { font-size: .72rem; color: var(--text-muted); opacity: .7; }

	/* Date divider */
	.date-divider {
		text-align: center;
		font-size: .62rem;
		color: var(--text-muted);
		margin: .5rem 0 .75rem;
		position: relative;
	}
	.date-divider::before, .date-divider::after {
		content: '';
		position: absolute;
		top: 50%;
		width: 30%;
		height: 1px;
		background: var(--border);
	}
	.date-divider::before { left: 0; }
	.date-divider::after  { right: 0; }

	/* Message group */
	.group {
		display: flex;
		gap: .5rem;
		margin-bottom: .5rem;
		align-items: flex-end;
	}
	.group.self { flex-direction: row-reverse; }

	.avatar {
		width: 28px; height: 28px;
		border-radius: 50%;
		background: var(--bg-hover);
		border: 1px solid var(--border);
		font-size: .65rem;
		font-weight: 700;
		color: var(--text-secondary);
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		font-family: var(--font-display);
	}

	.bubble-col {
		display: flex;
		flex-direction: column;
		gap: 2px;
		max-width: min(75%, 320px);
	}
	.group.self .bubble-col { align-items: flex-end; }

	.sender {
		font-size: .62rem;
		color: var(--text-muted);
		padding: 0 .4rem;
		margin-bottom: 1px;
	}

	/* Bubble */
	.bubble {
		padding: .5rem .75rem;
		border-radius: 16px;
		line-height: 1.5;
		position: relative;
	}

	.bubble.other {
		background: var(--bg-card);
		border: 1px solid var(--border);
		border-bottom-left-radius: 4px;
		color: var(--text-primary);
	}
	.bubble.other.last { border-bottom-left-radius: 4px; }

	.bubble.self {
		background: var(--red);
		border-bottom-right-radius: 4px;
		color: #fff;
	}

	.btext {
		font-size: .83rem;
		margin: 0;
		word-break: break-word;
		white-space: pre-wrap;
	}

	.bmeta {
		display: flex;
		align-items: center;
		gap: .3rem;
		justify-content: flex-end;
		margin-top: 2px;
	}
	.btime {
		font-size: .58rem;
		opacity: .65;
	}
	.bstatus {
		font-size: .6rem;
		opacity: .7;
	}

	/* Typing indicator */
	.typing-avatar { font-size: .7rem; letter-spacing: 1px; }
	.typing-bubble {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: .55rem .75rem;
		min-width: 50px;
	}
	.typing-dot {
		width: 6px; height: 6px;
		border-radius: 50%;
		background: var(--text-muted);
		animation: bounce .9s infinite;
	}
	.typing-dot:nth-child(2) { animation-delay: .15s; }
	.typing-dot:nth-child(3) { animation-delay: .30s; }
	@keyframes bounce { 0%,80%,100%{transform:translateY(0)} 40%{transform:translateY(-5px)} }

	.scroll-anchor { height: 1px; flex-shrink: 0; }

	/* ── Composer ────────────────────────────────────────────────── */
	.composer {
		display: flex;
		align-items: flex-end;
		gap: .5rem;
		padding: .65rem .85rem;
		background: var(--bg-secondary);
		border-top: 1px solid var(--border);
		flex-shrink: 0;
		padding-bottom: max(.65rem, env(safe-area-inset-bottom));
	}

	.composer-input {
		flex: 1;
		background: var(--bg-card);
		border: 1px solid var(--border);
		border-radius: 20px;
		padding: .6rem 1rem;
		color: var(--text-primary);
		font-family: var(--font-body);
		font-size: .85rem;
		line-height: 1.5;
		outline: none;
		resize: none;
		max-height: 120px;
		overflow-y: auto;
		transition: border-color .15s;
	}
	.composer-input:focus { border-color: rgba(255,45,45,.35); }
	.composer-input::placeholder { color: var(--text-muted); }

	.send-btn {
		width: 38px; height: 38px;
		border-radius: 50%;
		background: var(--red);
		border: none;
		color: #fff;
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		box-shadow: 0 0 12px var(--red-glow);
		transition: background .12s, transform .08s;
	}
	.send-btn:hover:not(:disabled) { background: var(--red-dim); }
	.send-btn:active:not(:disabled) { transform: scale(.92); }
	.send-btn:disabled { opacity: .35; cursor: not-allowed; box-shadow: none; }

	@keyframes blink { 0%,100%{opacity:1} 50%{opacity:.3} }
</style>
