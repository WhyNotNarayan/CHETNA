import { BleManager } from 'react-native-ble-plx';
import { Platform, PermissionsAndroid } from 'react-native';

const SERVICE_UUID = '19b10000-e8f2-537e-4f6c-d104768a1214';
const CHARACTERISTIC_UUID = '19b10001-e8f2-537e-4f6c-d104768a1214';
const DEVICE_NAME = 'CHETNA_SOS';

let manager = null;
try {
  manager = new BleManager();
} catch (e) {
  console.log('[BleService] BleManager initialization warning:', e.message || e);
}

let connectedDevice = null;
let isScanning = false;
let isConnected = false;
let statusListeners = new Set();
let triggerListeners = new Set();
let lastTriggerTime = 0;
const DEBOUNCE_MS = 3000; // 3 second debounce on mobile app side

// Request Android 12+ Bluetooth permissions
export async function requestBlePermissions() {
  if (Platform.OS === 'android') {
    if (Platform.Version >= 31) {
      const granted = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
      ]);
      return (
        granted['android.permission.BLUETOOTH_SCAN'] === PermissionsAndroid.RESULTS.GRANTED &&
        granted['android.permission.BLUETOOTH_CONNECT'] === PermissionsAndroid.RESULTS.GRANTED
      );
    } else {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
      );
      return granted === PermissionsAndroid.RESULTS.GRANTED;
    }
  }
  return true;
}

function notifyStatusChange(statusText, connectedBool) {
  isConnected = connectedBool;
  statusListeners.forEach(listener => listener({ status: statusText, isConnected: connectedBool }));
}

function notifySosTrigger(gadgetId) {
  const now = Date.now();
  if (now - lastTriggerTime < DEBOUNCE_MS) {
    console.log('[BleService] Duplicate BLE trigger debounced.');
    return;
  }
  lastTriggerTime = now;
  console.log('🚨 [BleService] BLE SOS BUTTON TRIGGER RECEIVED! Gadget ID:', gadgetId || 'default');
  triggerListeners.forEach(listener => listener(gadgetId));
}

export function subscribeBleStatus(callback) {
  statusListeners.add(callback);
  callback({ status: isConnected ? 'Connected' : isScanning ? 'Scanning...' : 'Disconnected', isConnected });
  return () => statusListeners.delete(callback);
}

export function subscribeBleTrigger(callback) {
  triggerListeners.add(callback);
  return () => triggerListeners.delete(callback);
}

export async function startBleScanAndConnect() {
  if (!manager) {
    notifyStatusChange('BLE Unavailable', false);
    return;
  }

  const hasPermissions = await requestBlePermissions();
  if (!hasPermissions) {
    console.log('[BleService] Bluetooth permissions not granted');
    notifyStatusChange('Permissions Denied', false);
    return;
  }

  // Ensure Bluetooth is Powered On
  const state = await manager.state();
  if (state !== 'PoweredOn') {
    notifyStatusChange('Turn ON Bluetooth', false);
    const subscription = manager.onStateChange((newState) => {
      if (newState === 'PoweredOn') {
        subscription.remove();
        startBleScanAndConnect();
      }
    }, true);
    return;
  }

  if (isConnected || isScanning) return;

  isScanning = true;
  notifyStatusChange('Scanning for CHETNA_SOS...', false);

  manager.startDeviceScan(null, { allowDuplicates: false }, async (error, device) => {
    if (error) {
      console.log('[BleService] Scan error:', error.message || error);
      isScanning = false;
      notifyStatusChange('Scan Error', false);
      setTimeout(startBleScanAndConnect, 5000);
      return;
    }

    if (device && (device.name === DEVICE_NAME || device.localName === DEVICE_NAME)) {
      console.log(`[BleService] Found ESP32 Device: ${device.name} (${device.id})`);
      manager.stopDeviceScan();
      isScanning = false;
      connectToDevice(device);
    }
  });

  // Stop scan after 12s and retry if not connected
  setTimeout(() => {
    if (isScanning && !isConnected) {
      manager.stopDeviceScan();
      isScanning = false;
      notifyStatusChange('Searching for ESP32...', false);
      setTimeout(startBleScanAndConnect, 5000);
    }
  }, 12000);
}

async function connectToDevice(device) {
  try {
    notifyStatusChange('Connecting to ESP32...', false);
    const connected = await device.connect();
    connectedDevice = connected;
    console.log('[BleService] Connected to ESP32!');

    await connected.discoverAllServicesAndCharacteristics();
    notifyStatusChange('CHETNA SOS Connected', true);

    // Listen for disconnect event
    connected.onDisconnected((err, dev) => {
      console.log('[BleService] ESP32 Disconnected:', err?.message || 'Device disconnected');
      connectedDevice = null;
      notifyStatusChange('Disconnected', false);
      setTimeout(startBleScanAndConnect, 3000); // Auto reconnect
    });

    // Monitor Characteristic for button press notifications
    connected.monitorCharacteristicForService(
      SERVICE_UUID,
      CHARACTERISTIC_UUID,
      (error, characteristic) => {
        if (error) {
          console.log('[BleService] Monitor error:', error.message || error);
          return;
        }

        if (characteristic && characteristic.value) {
          let gadgetId = 'e0079b00-7d97-4cbd-8059-a3c7d948a715';
          try {
            // Decode Base64 value sent by ESP32
            const decoded = atob(characteristic.value);
            if (decoded && decoded.length > 5 && decoded !== '1') {
              gadgetId = decoded.trim();
            }
          } catch (e) {}
          console.log('[BleService] Characteristic Notification Value:', characteristic.value, '-> Gadget ID:', gadgetId);
          notifySosTrigger(gadgetId);
        }
      }
    );
  } catch (err) {
    console.log('[BleService] Connection Error:', err.message || err);
    connectedDevice = null;
    notifyStatusChange('Connection Failed', false);
    setTimeout(startBleScanAndConnect, 5000);
  }
}

export function stopBleService() {
  if (manager && isScanning) {
    manager.stopDeviceScan();
    isScanning = false;
  }
  if (connectedDevice) {
    connectedDevice.cancelConnection().catch(() => {});
    connectedDevice = null;
  }
  notifyStatusChange('Disconnected', false);
}
