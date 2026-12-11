import { useState, useEffect, useRef, useCallback } from 'react';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import api from '../utils/api';
import { saveSosOffline, saveSosOfflineWithId, generateClientUuid } from '../utils/offlineSosService';
import {
  startBleScanAndConnect,
  stopBleService,
  subscribeBleStatus,
  subscribeBleTrigger
} from '../utils/bleService';

export function useBleSOS(navigation, userData) {
  const [bleStatus, setBleStatus] = useState('Disconnected');
  const [isBleConnected, setIsBleConnected] = useState(false);
  const isProcessing = useRef(false);

  // Re-use existing CHETNA SOS trigger workflow
  const triggerBleSOS = useCallback(async (gadgetIdFromBle) => {
    if (isProcessing.current) return;
    isProcessing.current = true;

    try {
      console.log('🚨 [useBleSOS] Physical Button Pressed -> Activating CHETNA SOS Workflow for Gadget:', gadgetIdFromBle || 'Preeti Gadget');
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        console.log('[useBleSOS] Location permission denied for BLE SOS');
        isProcessing.current = false;
        return;
      }

      const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const clientUuid = generateClientUuid();
      const activeGadgetId = gadgetIdFromBle || 'e0079b00-7d97-4cbd-8059-a3c7d948a715';
      const payload = {
        clientUuid,
        gadgetId: activeGadgetId,
        userId: userData?.id,
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        voiceTrigger: false,
        triggerType: 'PHYSICAL_BUTTON'
      };

      let response;
      try {
        console.log('[useBleSOS] Sending emergency alert to server...');
        response = await api.post('/alerts/trigger', payload);
      } catch (networkErr) {
        console.log('[useBleSOS] Network offline -> saving SOS to local SQLite queue...');
        await saveSosOfflineWithId(clientUuid, payload);
        if (navigation) {
          Speech.speak('Emergency SOS activated via Physical Button', { language: 'en-US' });
          navigation.navigate('SOSTracking', {
            alertId: clientUuid,
            isOffline: true
          });
        }
        isProcessing.current = false;
        return;
      }

      if (response.data?.success && navigation) {
        if (response.data.isRelay) {
          // Helper/Relay Phone (Urmila or Secret Cop) — Show helper confirmation
          const victim = response.data.victimName || 'Victim';
          Speech.speak(`Relayed emergency SOS for ${victim}`, { language: 'en-US' });
          Alert.alert(
            "✅ RELAY SUCCESSFUL",
            `Your phone successfully relayed the emergency SOS for ${victim} to Railway cloud. Rescuers and parents have been notified!`
          );
        } else {
          // Real Owner Phone (Preeti) — Launch Victim Tracking Screen
          Speech.speak('Emergency SOS activated via Physical Button', { language: 'en-US' });
          navigation.navigate('SOSTracking', {
            alertId: response.data.alertId,
            evidenceToken: response.data.evidenceToken,
            evidenceUrl: response.data.evidenceUrl
          });
        }
      }
    } catch (err) {
      console.error('[useBleSOS] SOS Trigger Error:', err);
    } finally {
      setTimeout(() => {
        isProcessing.current = false;
      }, 5000); // 5 second safety cooldown
    }
  }, [navigation, userData]);

  useEffect(() => {
    // Subscribe to BLE connection status updates
    const unsubscribeStatus = subscribeBleStatus(({ status, isConnected }) => {
      setBleStatus(status);
      setIsBleConnected(isConnected);
    });

    // Subscribe to BLE physical button triggers
    const unsubscribeTrigger = subscribeBleTrigger(() => {
      triggerBleSOS();
    });

    // Start scanning for ESP32 button
    startBleScanAndConnect();

    return () => {
      unsubscribeStatus();
      unsubscribeTrigger();
    };
  }, [triggerBleSOS]);

  return { bleStatus, isBleConnected };
}
