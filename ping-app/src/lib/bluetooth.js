// src/lib/bluetooth.js — Real BLE mesh for P.I.N.G.

export const PING_SERVICE_UUID      = '0000ff00-0000-1000-8000-00805f9b34fb';
export const PING_ALERT_CHAR_UUID   = '0000ff01-0000-1000-8000-00805f9b34fb';
export const PING_MESSAGE_CHAR_UUID = '0000ff02-0000-1000-8000-00805f9b34fb';

export function isBluetoothSupported() {
	if (typeof navigator === 'undefined') return false;
	return !!navigator.bluetooth;
}

/** Write encoded bytes to a GATT characteristic safely. */
async function writeChar(char, data) {
	const encoded = new TextEncoder().encode(data);
	try {
		await char.writeValueWithResponse(encoded);
	} catch {
		await char.writeValueWithoutResponse(encoded);
	}
}

/** Connect GATT, auto-reconnect if dropped. */
async function getServer(device) {
	if (!device?.gatt) return null;
	try {
		if (device.gatt.connected) return device.gatt;
		return await device.gatt.connect();
	} catch (e) {
		console.error('[BLE] GATT connect:', e.message);
		return null;
	}
}

/**
 * Scan for P.I.N.G. nodes OR any BLE device as fallback.
 * REAL — triggers native browser BLE picker.
 */
export async function requestPingDevice() {
	if (!isBluetoothSupported()) return null;
	try {
		return await navigator.bluetooth.requestDevice({
			filters: [{ namePrefix: 'PING' }, { name: 'P.I.N.G. Node' }],
			optionalServices: [PING_SERVICE_UUID]
		});
	} catch (e) {
		if (e.name === 'NotFoundError') {
			// No named node — open full picker for any device
			try {
				return await navigator.bluetooth.requestDevice({
					acceptAllDevices: true,
					optionalServices: [PING_SERVICE_UUID]
				});
			} catch { return null; }
		}
		return null;
	}
}

/**
 * Subscribe to incoming mesh notifications.
 * Fires onMessage(parsedObject) for every BLE packet received.
 */
export async function subscribeMesh(device, onMessage) {
	const server = await getServer(device);
	if (!server) return false;
	try {
		const svc  = await server.getPrimaryService(PING_SERVICE_UUID);
		const char = await svc.getCharacteristic(PING_ALERT_CHAR_UUID);
		await char.startNotifications();
		char.addEventListener('characteristicvaluechanged', (e) => {
			try {
				const txt = new TextDecoder().decode(e.target.value);
				onMessage(JSON.parse(txt));
			} catch { /* ignore malformed */ }
		});
		device.addEventListener('gattserverdisconnected', () => {
			onMessage({ type: 'DISCONNECTED', from: 'Mesh', msg: 'Node disconnected.', ts: Date.now() });
		});
		return true;
	} catch (e) {
		console.error('[BLE] Subscribe:', e.message);
		return false;
	}
}

/** Send SOS packet over BLE. */
export async function sendSOSPacket(device, payload) {
	const server = await getServer(device);
	if (!server) return false;
	try {
		const svc  = await server.getPrimaryService(PING_SERVICE_UUID);
		const char = await svc.getCharacteristic(PING_ALERT_CHAR_UUID);
		await writeChar(char, JSON.stringify({
			type: 'SOS', from: payload.username,
			lat: payload.lat, lng: payload.lng,
			msg: payload.message, ts: Date.now()
		}));
		return true;
	} catch (e) {
		console.error('[BLE] SOS send:', e.message);
		return false;
	}
}

/** Send chat message over BLE. */
export async function sendTextPacket(device, payload) {
	const server = await getServer(device);
	if (!server) return false;
	try {
		const svc  = await server.getPrimaryService(PING_SERVICE_UUID);
		const char = await svc.getCharacteristic(PING_MESSAGE_CHAR_UUID);
		await writeChar(char, JSON.stringify({
			type: 'MSG', from: payload.username,
			msg: payload.message, ts: Date.now()
		}));
		return true;
	} catch (e) {
		console.error('[BLE] MSG send:', e.message);
		return false;
	}
}

/** GPS with timeout. */
export function getCurrentLocation() {
	return new Promise((resolve) => {
		if (typeof navigator === 'undefined' || !navigator.geolocation) {
			resolve(null); return;
		}
		navigator.geolocation.getCurrentPosition(
			(p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
			() => resolve(null),
			{ timeout: 6000, maximumAge: 30000 }
		);
	});
}

/**
 * EMERGENCY CALL — tel: requires NO internet, works on any cellular signal.
 * Nigeria: 199 (police), 112 (GSM universal).
 * Browser will hand off to the phone dialler immediately.
 */
export function dialEmergency() {
	// Primary: Nigeria Police/Emergency
	window.location.href = 'tel:199';
}
export function dialFallback() {
	// GSM universal — works on any network worldwide
	window.location.href = 'tel:112';
}
