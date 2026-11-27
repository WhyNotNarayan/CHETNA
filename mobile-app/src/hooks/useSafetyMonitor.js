import { useState, useEffect, useRef } from 'react';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api from '../utils/api';
import { getLocalRedZones, saveRedZones } from '../database/localDb';
import { isTimeInRange } from '../utils/time';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// Track which zones the user is currently inside (persisted for exit detection)
const ACTIVE_ZONES_KEY = 'active_zones_inside';

const VOICE_ALERTS = {
  'SHARP_TURN': "Warning! Sharp turn ahead. Please slow down.",
  'DARK_AREA': "Warning! Low visibility area ahead. Stay alert.",
  'ANIMAL_ZONE': "Warning! Wild animal crossing area ahead.",
  'DEEP_WATER': "Warning! Deep water area. Please swim safely or avoid entering.",
  'ACCIDENT_ZONE': "Warning! Accident-prone area ahead. Proceed with caution.",
  'CRIME': "Warning! Reported unsafe area ahead. Stay alert.",
  'POTHOLE': "Warning! Pothole ahead. Drive carefully.",
  'DEFAULT': "Warning! You are approaching a high-risk area. Stay alert."
};

const VOICE_ALERTS_MR = {
  'SHARP_TURN': "सावधान! पुढे वळण आहे. कृपया वेग कमी करा.",
  'DARK_AREA': "सावधान! पुढे कमी दिसणारा भाग आहे. सतर्क रहा.",
  'ANIMAL_ZONE': "सावधान! पुढे वन्य प्राण्यांचा मार्ग आहे. काळजी घ्या.",
  'DEEP_WATER': "सावधान! पुढे खोल पाणी आहे. सुरक्षितपणे पळवा किंवा टाळा.",
  'ACCIDENT_ZONE': "सावधान! पुढे अपघात होण्याची शक्यता आहे. काळजी घ्या.",
  'CRIME': "सावधान! पुढे असुरक्षित भाग आहे. सतर्क रहा.",
  'POTHOLE': "सावधान! पुढे खड्डा आहे. काळजीपूर्वक वाहन चालवा.",
  'DEFAULT': "सावधान! तुम्ही उच्च जोखीम भागाजवळ येत आहात. सतर्क रहा."
};

const VOICE_ALERTS_HI = {
  'SHARP_TURN': "सावधान! आगे तेज़ मोड़ है। कृपया धीरे चलाएं।",
  'DARK_AREA': "सावधान! आगे कम रोशनी वाला क्षेत्र है। सतर्क रहें।",
  'ANIMAL_ZONE': "सावधान! आगे जंगली जानवरों का क्षेत्र है। सावधान रहें।",
  'DEEP_WATER': "सावधान! आगे गहरा पानी है। सुरक्षित रहें या बचें।",
  'ACCIDENT_ZONE': "सावधान! आगे दुर्घटना क्षेत्र है। सावधानी से जाएं।",
  'CRIME': "सावधान! आगे असुरक्षित क्षेत्र है। सतर्क रहें।",
  'POTHOLE': "सावधान! आगे गड्ढा है। धीरे चलाएं।",
  'DEFAULT': "सावधान! आप उच्च जोखिम क्षेत्र के पास पहुंच रहे हैं। सतर्क रहें।"
};

const NOTIF_TITLE = {
  en: (name) => `SAFETY ALERT: ${name}`,
  mr: (name) => `सुरक्षा इशारा: ${name}`,
  hi: (name) => `सुरक्षा चेतावनी: ${name}`,
};

const VOICE_EXIT_EN = "You have left the danger zone. This area is now safe.";
const VOICE_EXIT_MR = "तुम्ही धोकादायक भागाबाहेर आलात. हा भाग आता सुरक्षित आहे.";
const VOICE_EXIT_HI = "आप खतरनाक क्षेत्र से बाहर आ गए हैं। यह क्षेत्र अब सुरक्षित है।";

const VOICE_SAFE_EN = "You are entering a safe zone. Emergency help is nearby.";
const VOICE_SAFE_MR = "तुम्ही सुरक्षित क्षेत्रात प्रवेश करत आहात. आणीबाणी मदत जवळ आहे.";
const VOICE_SAFE_HI = "आप सुरक्षित क्षेत्र में प्रवेश कर रहे हैं। आपातकालीन सहायता पास में है।";

const NOTIF_SAFE_ZONE = {
  en: (name) => ({ title: `✅ Safe Zone: ${name}`, body: VOICE_SAFE_EN }),
  mr: (name) => ({ title: `✅ सुरक्षित क्षेत्र: ${name}`, body: VOICE_SAFE_MR }),
  hi: (name) => ({ title: `✅ सुरक्षित क्षेत्र: ${name}`, body: VOICE_SAFE_HI }),
};

// Emulators report a default US location — map to Sindhudurg for zone checks
// (real phones in India never match these bounds).
const sanitize = (latitude, longitude) =>
  latitude > 30 && latitude < 40 && longitude < -120
    ? { latitude: 16.0361, longitude: 73.5042 }
    : { latitude, longitude };

const NOTIF_SAFE_EXIT = {
  en: (name) => ({ title: `✅ Safe: ${name}`, body: VOICE_EXIT_EN }),
  mr: (name) => ({ title: `✅ सुरक्षित: ${name}`, body: VOICE_EXIT_MR }),
  hi: (name) => ({ title: `✅ सुरक्षित: ${name}`, body: VOICE_EXIT_HI }),
};

async function getLang() {
  try {
    return (await AsyncStorage.getItem('user_lang')) || 'en';
  } catch { return 'en'; }
}

function getLangVoice(lang) {
  if (lang === 'mr') return 'mr-IN';
  if (lang === 'hi') return 'hi-IN';
  return 'en-US';
}

const getKey = (zone) => {
  const type = zone.type || '';
  // Zones keep their content in `crimeType` — warningMessage/description are
  // usually empty, so include it or every zone falls back to the generic line.
  const desc = (zone.warningMessage || zone.description || zone.crimeType || '').toLowerCase();
  // Severity order: sharp turn > deep water > animals > accident > pothole > low light
  if (type === 'SHARP_TURN' || desc.includes('sharp turn')) return 'SHARP_TURN';
  if (type === 'DEEP_WATER' || desc.includes('water') || desc.includes('swim')) return 'DEEP_WATER';
  if (type === 'ANIMAL_ZONE' || desc.includes('animal')) return 'ANIMAL_ZONE';
  if (type === 'ACCIDENT_ZONE' || desc.includes('accident')) return 'ACCIDENT_ZONE';
  if (desc.includes('pothole')) return 'POTHOLE';
  if (type === 'DARK_AREA' || desc.includes('light')) return 'DARK_AREA';
  if (type === 'CRIME') return 'CRIME';
  return type || 'DEFAULT';
};

const getVoiceMessage = (zone, lang = 'en') => {
  const customDetail = zone.description || zone.warningMessage || zone.crimeType;
  const cases = zone.caseCount ? ` ${zone.caseCount} cases reported.` : '';
  if (customDetail) {
    if (lang === 'mr') return `सावधान! ${zone.name} मध्ये प्रवेश. ${customDetail}.${cases} सतर्क रहा.`;
    if (lang === 'hi') return `सावधान! ${zone.name} में प्रवेश. ${customDetail}.${cases} सतर्क रहें।`;
    return `Warning! Entering ${zone.name}. ${customDetail}.${cases} Stay alert.`;
  }
  const key = getKey(zone);
  if (lang === 'mr') return VOICE_ALERTS_MR[key] || VOICE_ALERTS_MR.DEFAULT;
  if (lang === 'hi') return VOICE_ALERTS_HI[key] || VOICE_ALERTS_HI.DEFAULT;
  return VOICE_ALERTS[key] || VOICE_ALERTS.DEFAULT;
};

const getNotificationBody = (zone, lang = 'en') => {
  const customDetail = zone.description || zone.warningMessage || zone.crimeType;
  const cases = zone.caseCount ? ` • ${zone.caseCount} cases` : '';
  if (customDetail) return `${customDetail}${cases}`;
  if (lang === 'mr') return 'तुम्ही उच्च जोखीम भागात आहात. सतर्क रहा आणि सुरक्षित रहा.';
  if (lang === 'hi') return 'आप उच्च जोखिम क्षेत्र में हैं। सतर्क रहें और सुरक्षित रहें.';
  return 'You are in a high-risk area. Stay alert and stay safe.';
};

const speakSafe = async (text, lang) => {
  try {
    const isSpeaking = await Speech.isSpeakingAsync().catch(() => false);
    if (isSpeaking) {
      await Speech.stop().catch(() => {});
    }
    const voiceLang = getLangVoice(lang);
    Speech.speak(text, {
      language: voiceLang,
      rate: 0.9,
      pitch: 1.0,
      onError: (err) => {
        console.log('[Speech] Preferred voice failed, falling back to en-US:', err);
        Speech.speak(text, { language: 'en-US', rate: 0.9, pitch: 1.0 });
      }
    });
  } catch (e) {
    console.log('[Speech] Error speaking:', e);
    Speech.speak(text, { language: 'en-US', rate: 0.9, pitch: 1.0 }).catch(() => {});
  }
};

function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function useSafetyMonitor(guardianTimer = null) {
  const [currentZone, setCurrentZone] = useState(null);
  const warnedZones = useRef(new Set());
  const locationWatcher = useRef(null);
  const lastZoneId = useRef(null);
  const lastSafeId = useRef(null);
  const zonesRef = useRef([]);
  const langRef = useRef('en');

  useEffect(() => {
    const requestNotif = async () => {
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') console.log('Notification permission not granted');
      langRef.current = await getLang();
    };
    requestNotif();

    const langInterval = setInterval(async () => {
      langRef.current = await getLang();
    }, 5000);
    return () => clearInterval(langInterval);
  }, []);

  const fetchZones = async () => {
    try {
      let redZones = await getLocalRedZones();
      if (redZones && redZones.length > 0) {
        const mapped = redZones.map(z => ({
          id: z.id,
          name: z.name,
          latitude: parseFloat(z.latitude),
          longitude: parseFloat(z.longitude),
          radius: parseFloat(z.radius) || 500,
          riskLevel: z.risk_level,
          startTime: z.start_time || z.startTime,
          endTime: z.end_time || z.endTime,
          description: z.description,
          warningMessage: z.warning_message || z.description,
          caseCount: z.case_count || z.caseCount,
          crimeType: z.crime_type || z.crimeType,
          type: z.type,
          isActive: z.is_active !== undefined ? (z.is_active !== false && z.is_active !== 0) : (z.isActive !== false && z.isActive !== 0)
        }));
        zonesRef.current = mapped;
      }

      const res = await api.get('/safety/red-zones');
      if (res.data.success && res.data.zones.length > 0) {
        const apiZones = res.data.zones.map(z => ({
          id: z.id,
          name: z.name,
          latitude: z.latitude,
          longitude: z.longitude,
          radius: z.radius || 500,
          riskLevel: z.riskLevel,
          startTime: z.startTime,
          endTime: z.endTime,
          description: z.description,
          warningMessage: z.warningMessage || z.description,
          caseCount: z.caseCount,
          crimeType: z.crimeType,
          type: z.type,
          isActive: z.isActive !== false && z.isActive !== 0
        }));
        zonesRef.current = apiZones;
        await saveRedZones(apiZones);
        console.log(`[SafetyMonitor] Loaded ${apiZones.length} zones from server`);
      }
    } catch (e) {
      console.log('[SafetyMonitor] Zone Fetch Error:', e.message || e);
    }
  };

  const checkLocationAgainstZones = async (latitude, longitude) => {
    const zones = zonesRef.current;
    let activeZoneFound = null;
    let safeFound = null;

    for (const zone of zones) {
      // Skip inactive zones
      if (zone.isActive === false) continue;

      // Skip zones outside their active hours (e.g., night-only crime zones)
      if (!isTimeInRange(zone.startTime, zone.endTime)) continue;

      const radius = zone.radius || 500;
      const dist = getDistance(latitude, longitude, zone.latitude, zone.longitude);

      if (dist <= radius + 100) {
        // Safe zones are tracked but must NEVER win over a danger zone
        const isActuallyDanger = (zone.caseCount && zone.caseCount > 0) || zone.crimeType || (zone.description && zone.description.trim().length > 0) || zone.type !== 'SAFE_ZONE';

        if (zone.type === 'SAFE_ZONE' && !isActuallyDanger) {
          if (!safeFound) safeFound = zone;
          continue;
        }

        activeZoneFound = zone;
        break;
      }
    }

    const currentZoneId = activeZoneFound ? activeZoneFound.id : null;
    const prevZoneId = lastZoneId.current;

    // Trigger alert ONLY when newly entering a zone and not yet warned during this visit
    if (activeZoneFound && currentZoneId !== prevZoneId) {
      if (!warnedZones.current.has(currentZoneId)) {
        warnedZones.current.add(currentZoneId);

        const lang = langRef.current;
        const msg = getVoiceMessage(activeZoneFound, lang);
        const bodyText = getNotificationBody(activeZoneFound, lang);

        speakSafe(msg, lang);

        const titleFn = NOTIF_TITLE[lang] || NOTIF_TITLE.en;
        await Notifications.scheduleNotificationAsync({
          content: {
            title: titleFn(activeZoneFound.name),
            body: bodyText,
            data: { zoneId: currentZoneId },
            sound: true,
          },
          trigger: null,
        });
      }
    }

    // Safe zone entry: announce POSITIVELY so detection is never silent
    const safeId = safeFound ? safeFound.id : null;
    if (safeId) {
      if (!activeZoneFound && !warnedZones.current.has(safeId)) {
        warnedZones.current.add(safeId);
        const lang = langRef.current;
        const safeMsg = lang === 'mr' ? VOICE_SAFE_MR : lang === 'hi' ? VOICE_SAFE_HI : VOICE_SAFE_EN;

        speakSafe(safeMsg, lang);

        const safeFn = NOTIF_SAFE_ZONE[lang] || NOTIF_SAFE_ZONE.en;
        const safeNotif = safeFn(safeFound.name);
        await Notifications.scheduleNotificationAsync({
          content: { title: safeNotif.title, body: safeNotif.body, data: { zoneId: safeId, type: 'safe_zone_entry' }, sound: true },
          trigger: null,
        });
      }
      lastSafeId.current = safeId;
    } else if (lastSafeId.current) {
      // Left the safe zone — re-arm so the next entry announces again
      warnedZones.current.delete(lastSafeId.current);
      lastSafeId.current = null;
    }

    // Exit detection: user was inside a zone but is now outside
    if (prevZoneId && !currentZoneId) {
      // User left the zone — send "area is safe" notification
      const exitedZone = zones.find(z => z.id === prevZoneId);
      if (exitedZone) {
        const lang = langRef.current;
        const exitMsg = lang === 'mr' ? VOICE_EXIT_MR : lang === 'hi' ? VOICE_EXIT_HI : VOICE_EXIT_EN;

        speakSafe(exitMsg, lang);

        const exitNotifFn = NOTIF_SAFE_EXIT[lang] || NOTIF_SAFE_EXIT.en;
        const exitNotif = exitNotifFn(exitedZone.name);
        await Notifications.scheduleNotificationAsync({
          content: {
            title: exitNotif.title,
            body: exitNotif.body,
            data: { zoneId: exitedZone.id, type: 'zone_exit' },
            sound: true,
          },
          trigger: null,
        });
      }
      // Re-arm immediately on EXIT — remove from warnedZones so re-entering triggers warning again
      warnedZones.current.delete(prevZoneId);
    }
    lastZoneId.current = currentZoneId;

    setCurrentZone(activeZoneFound);

    if (guardianTimer) {
      if (currentZoneId && !prevZoneId) {
        guardianTimer.startSession(activeZoneFound, latitude, longitude);
      } else if (!currentZoneId && prevZoneId) {
        guardianTimer.completeSession();
      }
    }
  };

  useEffect(() => {
    fetchZones();
    const interval = setInterval(fetchZones, 300000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;

    const startMonitoring = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') {
          console.log('[SafetyMonitor] Location permission denied');
          return;
        }

        locationWatcher.current = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 3000,
            distanceInterval: 5,
          },
          async (location) => {
            if (!active) return;
            // Emulator fix: default US GPS → Sindhudurg (matches navigator)
            const { latitude, longitude } = sanitize(location.coords.latitude, location.coords.longitude);
            await checkLocationAgainstZones(latitude, longitude);
          }
        );
        console.log('[SafetyMonitor] Location watcher started');
      } catch (err) {
        console.warn('[SafetyMonitor] Error starting monitor:', err);
      }
    };

    startMonitoring();

    return () => {
      active = false;
      if (locationWatcher.current) {
        locationWatcher.current.remove();
        locationWatcher.current = null;
      }
    };
  }, []);

  return { currentZone };
}
