import React, { useState, useEffect, useRef, useContext, useCallback } from 'react';
import {
  View, Text, StyleSheet, TextInput, TouchableOpacity,
  SafeAreaView, Alert, ActivityIndicator, ScrollView,
  KeyboardAvoidingView, Platform, Dimensions, StatusBar
} from 'react-native';
import MapView, { Marker, Polyline, Circle } from '../components/MapWrapper';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { LinearGradient } from 'expo-linear-gradient';
import {
  Navigation, Search, X, Play, Square, AlertTriangle,
  ChevronLeft, MapPin, Clock, Volume2, ShieldAlert
} from 'lucide-react-native';
import { ThemeContext } from '../context/ThemeContext';
import { LanguageContext } from '../context/LanguageContext';
import api from '../utils/api';
import { ensurePermission, PERMISSIONS } from '../utils/permissionHelper';
import { getLocalRedZones } from '../database/localDb';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const { width, height } = Dimensions.get('window');

// ─────────────────────────────────────────────
//  HELPERS
// ─────────────────────────────────────────────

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

function parseTime(timeStr) {
  if (!timeStr) return null;
  const parts = timeStr.trim().split(' ');
  if (parts.length < 2) return null;
  const [time, period] = parts;
  let [hours, minutes] = time.split(':').map(Number);
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return { hours, minutes };
}

function isTimeInRange(startTime, endTime) {
  const start = parseTime(startTime);
  const end = parseTime(endTime);
  if (!start || !end) return true;
  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const startMins = start.hours * 60 + start.minutes;
  const endMins = end.hours * 60 + end.minutes;
  if (startMins <= endMins) return nowMins >= startMins && nowMins <= endMins;
  return nowMins >= startMins || nowMins <= endMins;
}

function shouldAlert(zone) {
  const type = (zone.crimeType || '').toLowerCase();
  if (type.includes('sharp')) return true;
  return isTimeInRange(zone.startTime, zone.endTime);
}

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

function getLangVoice(lang) {
  if (lang === 'mr') return 'mr-IN';
  if (lang === 'hi') return 'hi-IN';
  return 'en-US';
}

// Emulators report a default US location — teleport to Sindhudurg so zone
// checks work in the emulator (real phones in India never match this).
function sanitizeCoords(latitude, longitude) {
  if (latitude > 30 && latitude < 40 && longitude < -120) {
    return { latitude: 16.0361, longitude: 73.5042 };
  }
  return { latitude, longitude };
}

function safeZoneMsg(lang) {
  if (lang === 'mr') return 'तुम्ही सुरक्षित क्षेत्रात प्रवेश करत आहात. आणीबाणी मदत जवळ आहे.';
  if (lang === 'hi') return 'आप सुरक्षित क्षेत्र में प्रवेश कर रहे हैं। आपातकालीन सहायता पास में है।';
  return 'You are entering a safe zone. Emergency help is nearby.';
}

function buildVoiceMsg(zone, lang) {
  const type = zone.type || '';
  // Production zones keep their content in `crimeType` ("Deep Water", "sharp
  // turn" …) — warningMessage/description are usually empty, so match on it
  // too, otherwise every zone speaks the generic CRIME line.
  const desc = (zone.warningMessage || zone.description || zone.crimeType || '').toLowerCase();

  let key = type;
  // Severity order: sharp turn > deep water > animals > accident > pothole > low light.
  // (Multi-hazard zones like "Deep Water, No Lights" must not match `light` first.)
  if (type === 'SHARP_TURN' || desc.includes('sharp turn')) key = 'SHARP_TURN';
  else if (type === 'DEEP_WATER' || desc.includes('water') || desc.includes('swim')) key = 'DEEP_WATER';
  else if (type === 'ANIMAL_ZONE' || desc.includes('animal')) key = 'ANIMAL_ZONE';
  else if (type === 'ACCIDENT_ZONE' || desc.includes('accident')) key = 'ACCIDENT_ZONE';
  else if (desc.includes('pothole')) key = 'POTHOLE';
  else if (type === 'DARK_AREA' || desc.includes('light')) key = 'DARK_AREA';
  else if (type === 'CRIME') key = 'CRIME';

  if (lang === 'mr') {
    if (VOICE_ALERTS_MR[key]) return VOICE_ALERTS_MR[key];
    const name = zone.name || 'धोका क्षेत्र';
    const crime = zone.crimeType || 'धोका';
    return `सावधान! ${name} जवळ ${crime} आहे. काळजी घ्या.`;
  }

  if (lang === 'hi') {
    if (VOICE_ALERTS_HI[key]) return VOICE_ALERTS_HI[key];
    const name = zone.name || 'खतरनाक क्षेत्र';
    const crime = zone.crimeType || 'खतरा';
    return `सावधान! ${name} के पास ${crime} है। सतर्क रहें।`;
  }

  return VOICE_ALERTS[key] || VOICE_ALERTS.DEFAULT;
}

let lastNominatimRequestAt = 0;

async function parseExternalJson(response, serviceName) {
  const contentType = response.headers.get('content-type') || 'unknown content type';
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`${serviceName} returned HTTP ${response.status}.`);
  }

  try {
    return JSON.parse(body);
  } catch {
    throw new Error(
      `${serviceName} returned a non-JSON response (HTTP ${response.status}, ${contentType}).`
    );
  }
}

async function searchNominatim(query) {
  const delay = Math.max(0, 1000 - (Date.now() - lastNominatimRequestAt));
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  lastNominatimRequestAt = Date.now();

  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&viewbox=73.3,16.5,74.2,15.6&q=${encodeURIComponent(query)}`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'CHETNA Safety App/1.0 (location search)',
    },
  });
  const places = await parseExternalJson(response, 'OpenStreetMap location search');
  if (!Array.isArray(places)) {
    throw new Error('OpenStreetMap location search returned an invalid response.');
  }

  return places
    .filter((place) => Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lon)))
    .map((place) => ({
      display_name: place.display_name,
      lat: Number(place.lat),
      lon: Number(place.lon),
      name: place.name || place.display_name.split(',')[0],
    }));
}

// ─────────────────────────────────────────────
//  MAIN SCREEN
// ─────────────────────────────────────────────

export default function AINavigatorScreen({ route, navigation }) {
  const { themeMode } = useContext(ThemeContext);
  const { lang, t } = useContext(LanguageContext);
  const insets = useSafeAreaInsets();

  const mapRef = useRef(null);
  const locationWatcher = useRef(null);
  const alertedZones = useRef(new Set());
  const startNavRef = useRef(null);
  const searchRequestId = useRef(0);

  const [currentLocation, setCurrentLocation] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [destination, setDestination] = useState(null);
  const [allRoutes, setAllRoutes] = useState([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [dangerZones, setDangerZones] = useState([]);
  const [filteredDangers, setFilteredDangers] = useState([]);
  const [isNavigating, setIsNavigating] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [activeAlertZone, setActiveAlertZone] = useState(null);
  const [zonesError, setZonesError] = useState(false);
  const [eta, setEta] = useState(null);
  const [distance, setDistance] = useState(null);
  const [isRescue, setIsRescue] = useState(route.params?.rescueMission || false);

  useEffect(() => {
    const init = async () => {
      const coords = await initLocation();
      await fetchDangerZones();

      if (route.params?.rescueMission && route.params?.targetCoords) {
        handleRescueSetup(route.params.targetCoords, coords);
      }
    };
    init();
    return () => stopNavigation();
  }, [route.params]);

  const handleRescueSetup = async (targetCoords, currentCoords) => {
    setIsRescue(true);
    let origin = route.params?.copCoords || currentCoords;
    if (!origin || !origin.latitude) {
      const freshLoc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null);
      if (freshLoc) origin = sanitizeCoords(freshLoc.coords.latitude, freshLoc.coords.longitude);
    }

    const dest = {
      latitude: targetCoords.latitude,
      longitude: targetCoords.longitude,
      name: `RESCUE: ${targetCoords.name}`
    };
    await selectDestination(dest, origin);
    // Auto-start for rescue. MUST call through the ref — the closure captured
    // here still had destination=null (state not committed yet), so the old
    // `startNavigation()` no-op'd and rescue missions never announced/voiced.
    setTimeout(() => { if (startNavRef.current) startNavRef.current(); }, 1500);
  };

  // 🎯 NEW: Debounced Live Search
  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      if (searchQuery.trim().length > 2 && !destination) {
        handleSearch();
      }
    }, 600);

    return () => clearTimeout(delayDebounceFn);
  }, [searchQuery]);

  const initLocation = async () => {
    const hasLoc = await ensurePermission(PERMISSIONS.LOCATION);
    if (!hasLoc) return null;

    const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    const coords = sanitizeCoords(loc.coords.latitude, loc.coords.longitude);
    if (coords.latitude !== loc.coords.latitude) {
      console.log('🧪 Emulator detected: Auto-teleporting to Sindhudurg');
    }

    setCurrentLocation(coords);
    mapRef.current?.animateToRegion({ ...coords, latitudeDelta: 0.05, longitudeDelta: 0.05 }, 800);
    return coords;
  };

  const fetchDangerZones = async () => {
    setZonesError(false);
    // 1. Public endpoint — works even with an expired/missing login token
    try {
      const res = await api.get('/safety/red-zones');
      if (res.data.success && res.data.zones && res.data.zones.length > 0) {
        setDangerZones(res.data.zones);
        return;
      }
    } catch (e) { /* fall through */ }
    // 2. Admin endpoint fallback
    try {
      const res = await api.get('/admin/red-zones');
      if (res.data.success && res.data.zones && res.data.zones.length > 0) {
        setDangerZones(res.data.zones);
        return;
      }
    } catch (e) { /* fall through */ }
    // 3. Offline: zones cached in local SQLite
    try {
      const local = await getLocalRedZones();
      if (local && local.length > 0) {
        setDangerZones(local.map(z => ({
          id: z.id,
          name: z.name,
          latitude: parseFloat(z.latitude),
          longitude: parseFloat(z.longitude),
          radius: parseFloat(z.radius) || 300,
          warningMessage: z.warning_message,
          type: z.type,
          startTime: z.start_time,
          endTime: z.end_time
        })));
        return;
      }
    } catch (e) { /* fall through */ }
    setZonesError(true);
  };

  const handleSearch = async (allowFallback = false) => {
    const query = searchQuery.trim();
    if (!query) return;

    const requestId = ++searchRequestId.current;
    setIsSearching(true);
    try {
      let photonResults = [];
      let photonError;
      try {
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=10&lat=${currentLocation?.latitude || 16.0}&lon=${currentLocation?.longitude || 73.6}&bbox=73.3,15.6,74.2,16.5`;
        const response = await fetch(url, { headers: { Accept: 'application/json' } });
        const data = await parseExternalJson(response, 'Photon location search');
        if (!Array.isArray(data.features)) {
          throw new Error('Photon location search returned an invalid response.');
        }

        photonResults = data.features.map((feature) => ({
          display_name: `${feature.properties.name || ''} ${feature.properties.city || feature.properties.district || ''} ${feature.properties.state || ''}`.trim(),
          lat: feature.geometry.coordinates[1],
          lon: feature.geometry.coordinates[0],
          name: feature.properties.name || 'Unknown',
        })).filter((place) => place.display_name.length > 0);
        if (photonResults.length === 0) {
          photonError = new Error('Photon found no matching locations.');
        }
      } catch (error) {
        photonError = error;
      }

      if (requestId !== searchRequestId.current) return;
      if (photonResults.length > 0) {
        setSearchResults(photonResults);
        return;
      }

      if (!allowFallback) {
        setSearchResults([]);
        console.warn('[LocationSearch] Photon unavailable; submit the search to try OpenStreetMap.', photonError.message);
        return;
      }

      try {
        const results = await searchNominatim(query);
        if (requestId !== searchRequestId.current) return;
        setSearchResults(results);
        if (results.length === 0) {
          Alert.alert('No locations found', 'Try another place name or add the district/state.');
        }
      } catch (fallbackError) {
        if (requestId !== searchRequestId.current) return;
        console.error('[LocationSearch] Geocoding failed:', fallbackError);
        Alert.alert(
          'Search Error',
          `${fallbackError.message} Photon: ${photonError.message}`
        );
      }
    } finally {
      if (requestId === searchRequestId.current) setIsSearching(false);
    }
  };

  const selectDestination = async (place, currentCoords) => {
    // Handle both Photon search result or direct coordinate object
    const dest = place.latitude ?
      { ...place } :
      { latitude: parseFloat(place.lat), longitude: parseFloat(place.lon), name: place.display_name.split(',')[0] };

    const origin = currentCoords || currentLocation;
    if (!origin) throw new Error('No location');

    setDestination(dest);
    setSearchResults([]);
    setSearchQuery(dest.name);
    setIsLoadingRoute(true);

    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${origin.longitude},${origin.latitude};${dest.longitude},${dest.latitude}?overview=full&geometries=geojson&alternatives=3`;
      const res = await fetch(url);
      const data = await parseExternalJson(res, 'OpenStreetMap route service');

      if (data.routes && data.routes.length > 0) {
        let safestIndex = 0;
        let minDangerCount = Infinity;

        const processed = data.routes.map((route, index) => {
          const coords = route.geometry.coordinates.map(([lon, lat]) => ({ latitude: lat, longitude: lon }));
          let routeDangers = 0;
          dangerZones.forEach(zone => {
            if (zone.type === 'SAFE_ZONE') return; // safe zone ≠ danger for route scoring
            if (!shouldAlert(zone)) return;
            const isOn = coords.some(pt => getDistance(pt.latitude, pt.longitude, zone.latitude, zone.longitude) <= (zone.radius || 300));
            if (isOn) routeDangers++;
          });
          if (routeDangers < minDangerCount) { minDangerCount = routeDangers; safestIndex = index; }
          return { ...route, coords, dangerCount: routeDangers, midPoint: coords[Math.floor(coords.length / 2)] };
        });

        // 🎯 NEW: Filter danger zones to only those appearing on any of the 3 routes
        const activeOnRoutes = dangerZones.filter(zone => {
          return processed.some(route =>
            route.coords.some(pt => getDistance(pt.latitude, pt.longitude, zone.latitude, zone.longitude) <= (zone.radius || 400))
          );
        });
        setFilteredDangers(activeOnRoutes);

        setAllRoutes(processed);
        setSelectedRouteIndex(safestIndex);
        updateRouteInfo(processed[safestIndex]);
        mapRef.current?.fitToCoordinates([origin, dest], { edgePadding: { top: 120, right: 40, bottom: 220, left: 40 }, animated: true });
      }
    } catch (e) {
      console.warn('Route fetch error:', e.message || e);
      Alert.alert('Route Error', e.message || 'Could not calculate a route.');
    } finally {
      setIsLoadingRoute(false);
    }
  };

  const updateRouteInfo = (route) => {
    if (route && route.distance !== undefined) {
      setDistance(`${(route.distance / 1000).toFixed(1)} km`);
      setEta(`${Math.round(route.duration / 60)} min`);
    }
  };

  const handleRouteSelect = (index) => {
    setSelectedRouteIndex(index);
    updateRouteInfo(allRoutes[index]);
  };

  const startNavigation = async () => {
    if (!destination) return;

    const hasLoc = await ensurePermission(PERMISSIONS.LOCATION);
    if (!hasLoc) return;

    alertedZones.current.clear();
    setIsNavigating(true);
    const welcome = lang === 'mr' ? `नेव्हिगेशन सुरू. ${destination.name} कडे जात आहे.` : lang === 'hi' ? `नेविगेशन शुरू। ${destination.name} की ओर जा रहे हैं।` : `Starting navigation to ${destination.name}.`;
    Speech.stop();
    Speech.speak(welcome, { language: getLangVoice(lang) });

    locationWatcher.current = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 3000, distanceInterval: 10 }, (loc) => {
      // Emulator GPS fix must apply HERE too — otherwise the watcher keeps
      // feeding US coordinates and zone detection never fires outside India.
      const pos = sanitizeCoords(loc.coords.latitude, loc.coords.longitude);
      setCurrentLocation(pos);
      checkDangerRef.current && checkDangerRef.current(pos);
      mapRef.current?.animateToRegion({ ...pos, latitudeDelta: 0.01, longitudeDelta: 0.01 }, 500);
    });
  };

  const stopNavigation = () => {
    if (locationWatcher.current) { locationWatcher.current.remove(); locationWatcher.current = null; }
    setIsNavigating(false);
    setActiveAlertZone(null);
    Speech.stop();
  };

  // The location watcher is created once inside startNavigation and captures
  // whatever checkDanger existed at that moment — keep a ref to the latest
  // one so zone/language updates are never missed.
  const checkDangerRef = useRef(null);

  const checkDanger = useCallback((pos) => {
    const insideIds = new Set();

    dangerZones.forEach(zone => {
      const dist = getDistance(pos.latitude, pos.longitude, zone.latitude, zone.longitude);
      if (dist > (zone.radius || 300)) return;
      if (!shouldAlert(zone)) return;
      insideIds.add(zone.id);
      if (alertedZones.current.has(zone.id)) return;
      alertedZones.current.add(zone.id);

      if (zone.type === 'SAFE_ZONE') {
        // Safe zones announce POSITIVELY (no red danger banner) — detection
        // must never be silent, it just must not lie about danger.
        Speech.stop();
        Speech.speak(safeZoneMsg(lang), { language: getLangVoice(lang) });
        return;
      }

      setActiveAlertZone(zone);
      // Preempt anything still speaking (SafetyMonitor runs on the
      // dashboard underneath and calls Speech.stop() on its own alerts)
      Speech.stop();
      Speech.speak(buildVoiceMsg(zone, lang), { language: getLangVoice(lang) });
      setTimeout(() => {
        setActiveAlertZone(prev => (prev && prev.id === zone.id ? null : prev));
      }, 8000);
    });

    // Re-arm ONLY after actually leaving the zone. The old code cleared the
    // alert after 8s regardless — so standing inside a zone re-spoke the
    // warning every ~8-11 seconds forever.
    for (const id of alertedZones.current) {
      if (!insideIds.has(id)) alertedZones.current.delete(id);
    }
  }, [dangerZones, lang]);

  checkDangerRef.current = checkDanger;

  const getZoneColor = (zone) => {
    // Outside the zone's active hours → dim grey so the map matches the
    // voice behaviour (night-only zones look inactive during the day)
    if (!shouldAlert(zone)) return '#6B7280';
    const type = (zone.crimeType || '').toLowerCase();
    if (type.includes('sharp')) return '#F59E0B'; // Sharp turns are cautionary (Orange)

    const count = zone.caseCount || 0;
    if (count > 20) return '#EF4444'; // Red (Danger)
    if (count > 10) return '#F59E0B'; // Orange (Warning)
    return '#10B981'; // Dark Green (Low Risk)
  };

  // Latest startNavigation for deferred callers (rescue auto-start)
  startNavRef.current = startNavigation;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFillObject}
        showsUserLocation={true}
        initialRegion={{ latitude: 16.027, longitude: 73.688, latitudeDelta: 0.8, longitudeDelta: 0.8 }}
      >
        {allRoutes.map((route, i) => (
          <Polyline
            key={`r-${i}`}
            coordinates={route.coords}
            strokeColor={i === selectedRouteIndex ? "#00B0FF" : "#B0BEC5"}
            strokeWidth={i === selectedRouteIndex ? 6 : 4}
            zIndex={i === selectedRouteIndex ? 100 : 90}
            tappable={true}
            onPress={() => handleRouteSelect(i)}
          />
        ))}

        {allRoutes.length > 1 && allRoutes.map((route, i) => (
          <Marker key={`b-${i}`} coordinate={route.midPoint} anchor={{ x: 0.5, y: 0.5 }} onPress={() => handleRouteSelect(i)} zIndex={150}>
            <View style={[styles.dangerBadge, i === selectedRouteIndex ? styles.dangerBadgeActive : styles.dangerBadgeDim]}>
              <AlertTriangle color="#FFF" size={12} />
              <Text style={styles.dangerBadgeText}>{route.dangerCount}</Text>
            </View>
          </Marker>
        ))}

        {destination && (
          <Marker coordinate={destination} title={destination.name} icon={isRescue ? '👧' : null} zIndex={120}>
            {isRescue ? (
              <View style={styles.girlAvatarMarker}>
                <Text style={styles.avatarEmoji}>👧</Text>
              </View>
            ) : (
              <View style={styles.destMarker}><MapPin color="#FFF" size={20} fill="#FFF" /></View>
            )}
          </Marker>
        )}

        {isRescue && currentLocation && (
          <Marker coordinate={currentLocation} title="Secret Cop (You)" icon="👮‍♂️" zIndex={130}>
            <View style={styles.copAvatarMarker}>
              <Text style={styles.avatarEmoji}>👮‍♂️</Text>
            </View>
          </Marker>
        )}

        {destination && filteredDangers.map((zone) => {
          const color = getZoneColor(zone);
          return (
            <React.Fragment key={zone.id}>
              <Circle center={{ latitude: zone.latitude, longitude: zone.longitude }} radius={zone.radius || 300} fillColor={`${color}22`} strokeColor={color} strokeWidth={1} />
              <Marker coordinate={{ latitude: zone.latitude, longitude: zone.longitude }} zIndex={80}>
                <View style={[styles.zoneMarker, { backgroundColor: color }]}>
                  <Text style={styles.zoneMarkerText}>{(zone.crimeType || '').toLowerCase().includes('sharp') ? '🛞' : '⚠️'}</Text>
                </View>
              </Marker>
            </React.Fragment>
          );
        })}
      </MapView>

      <SafeAreaView style={styles.topOverlay}>
        <LinearGradient colors={['rgba(0,0,0,0.85)', 'transparent']} style={styles.topGradient}>
          {isRescue && (
            <View style={styles.rescueHeader}>
              <ShieldAlert color="#FFF" size={18} />
              <Text style={styles.rescueHeaderText}>LIVE RESCUE MISSION ACTIVE</Text>
            </View>
          )}
          <View style={styles.topRow}>
            <TouchableOpacity onPress={() => { stopNavigation(); navigation.goBack(); }} style={styles.backBtn}><ChevronLeft color="#FFF" size={24} /></TouchableOpacity>
            <View style={styles.titleBlock}><Navigation color="#4FC3F7" size={18} /><Text style={styles.topTitle}>AI Navigator</Text></View>
            <View style={styles.statusDot}><View style={[styles.dot, { backgroundColor: isNavigating ? '#00E676' : '#666' }]} /><Text style={styles.statusText}>{isNavigating ? 'LIVE' : 'IDLE'}</Text></View>
          </View>
          {!isNavigating && (
            <View style={styles.searchContainer}>
              <View style={styles.searchBar}>
                <TouchableOpacity onPress={() => handleSearch(true)} disabled={isSearching}>
                  {isSearching ? <ActivityIndicator color="#888" size="small" /> : <Search color="#888" size={18} />}
                </TouchableOpacity>
                <TextInput
                  style={styles.searchInput}
                  placeholder={t('search_dest')}
                  placeholderTextColor="#888"
                  value={searchQuery}
                  returnKeyType="search"
                  onSubmitEditing={() => handleSearch(true)}
                  onChangeText={(txt) => {
                    searchRequestId.current++;
                    setIsSearching(false);
                    setSearchQuery(txt);
                    if (destination) setDestination(null);
                  }}
                />
                {searchQuery.length > 0 && <TouchableOpacity onPress={() => { setSearchQuery(''); setSearchResults([]); setDestination(null); setFilteredDangers([]); }}><X color="#888" size={18} /></TouchableOpacity>}
              </View>
            </View>
          )}
          {searchResults.length > 0 && (
            <View style={styles.resultsContainer}>
              <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 220 }}>
                {searchResults.map((p, i) => (
                  <TouchableOpacity key={i} style={styles.resultItem} onPress={() => selectDestination(p)}><MapPin color="#4FC3F7" size={14} /><Text style={styles.resultText} numberOfLines={2}>{p.display_name}</Text></TouchableOpacity>
                ))}
              </ScrollView>
              <Text style={styles.searchAttribution}>Search data © OpenStreetMap contributors</Text>
            </View>
          )}
          {zonesError && (
            <TouchableOpacity onPress={fetchDangerZones} style={styles.zonesWarn}>
              <AlertTriangle color="#FFF" size={14} />
              <Text style={styles.zonesWarnText}>⚠ Danger zones failed to load — tap to retry</Text>
            </TouchableOpacity>
          )}
        </LinearGradient>
      </SafeAreaView>

      {activeAlertZone && (
        <View style={styles.alertBanner}>
          <LinearGradient colors={['#FF1744', '#FF6D00']} style={styles.alertBannerInner} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}>
            <AlertTriangle color="#FFF" size={24} />
            <View style={styles.alertBannerText}><Text style={styles.alertBannerTitle}>{activeAlertZone.name}</Text><Text style={styles.alertBannerSub}>{activeAlertZone.crimeType}</Text></View>
            <Volume2 color="#FFF" size={20} />
          </LinearGradient>
        </View>
      )}

      <View style={[styles.bottomPanel, { paddingBottom: insets.bottom }]}>
        <LinearGradient colors={['transparent', 'rgba(0,0,0,0.95)']} style={styles.bottomGradient}>
          {destination && eta && (
            <View style={styles.etaRow}>
              <View style={styles.etaCard}><Clock color="#4FC3F7" size={16} /><Text style={styles.etaValue}>{eta}</Text><Text style={styles.etaLabel}>{t('eta')}</Text></View>
              <View style={styles.etaDivider} /><View style={styles.etaCard}><Navigation color="#4FC3F7" size={16} /><Text style={styles.etaValue}>{distance}</Text><Text style={styles.etaLabel}>{t('distance')}</Text></View>
              <View style={styles.etaDivider} /><View style={styles.etaCard}><AlertTriangle color="#FF6B00" size={16} /><Text style={styles.etaValue}>{allRoutes[selectedRouteIndex]?.dangerCount || 0}</Text><Text style={styles.etaLabel}>{t('active_zones')}</Text></View>
            </View>
          )}
          {destination && <Text style={styles.destName} numberOfLines={1}>📍 {destination.name}</Text>}
          {isLoadingRoute && <View style={styles.loadingRow}><ActivityIndicator color="#4FC3F7" size="small" /><Text style={styles.loadingText}>{t('calc_route')}</Text></View>}
          <TouchableOpacity style={isNavigating ? styles.stopBtn : styles.startBtn} onPress={isNavigating ? stopNavigation : startNavigation} disabled={!destination || isLoadingRoute}>
            <LinearGradient colors={isNavigating ? ['#FF1744', '#C62828'] : ['#1E90FF', '#6A00F4']} style={styles.startBtnGrad} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}>
              {isNavigating ? <Square color="#FFF" size={20} fill="#FFF" /> : <Play color="#FFF" size={20} fill="#FFF" />}
              <Text style={styles.startBtnText}>{isNavigating ? t('stop_nav') : t('start_nav')}</Text>
            </LinearGradient>
          </TouchableOpacity>
        </LinearGradient>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  topOverlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 },
  topGradient: { paddingHorizontal: 15, paddingBottom: 20 },
  rescueHeader: { backgroundColor: '#FF1744', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 8, borderRadius: 10, marginBottom: 10 },
  rescueHeaderText: { color: '#FFF', fontWeight: '900', fontSize: 12, letterSpacing: 1 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, marginBottom: 12 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.15)', justifyContent: 'center', alignItems: 'center' },
  titleBlock: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topTitle: { color: '#FFF', fontSize: 18, fontWeight: 'bold' },
  statusDot: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { color: '#FFF', fontSize: 11, fontWeight: 'bold' },
  searchContainer: { flexDirection: 'row', gap: 10 },
  searchBar: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF', borderRadius: 14, paddingHorizontal: 14, height: 48, gap: 10 },
  searchInput: { flex: 1, fontSize: 15, color: '#333' },
  searchBtn: { backgroundColor: '#1E90FF', borderRadius: 14, width: 55, justifyContent: 'center', alignItems: 'center' },
  searchBtnText: { color: '#FFF', fontWeight: 'bold' },
  resultsContainer: { backgroundColor: '#FFF', borderRadius: 14, marginTop: 5, elevation: 8 },
  zonesWarn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,23,68,0.9)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, marginTop: 8 },
  zonesWarnText: { color: '#FFF', fontSize: 12, fontWeight: 'bold', flex: 1 },
  resultItem: { flexDirection: 'row', alignItems: 'center', padding: 14, gap: 10, borderBottomWidth: 1, borderBottomColor: '#F0F0F0' },
  resultText: { flex: 1, fontSize: 13, color: '#333' },
  searchAttribution: { color: '#666', fontSize: 10, paddingHorizontal: 10, paddingVertical: 5 },
  alertBanner: { position: 'absolute', top: 160, left: 15, right: 15, zIndex: 20, borderRadius: 16, overflow: 'hidden' },
  alertBannerInner: { flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 },
  alertBannerText: { flex: 1 },
  alertBannerTitle: { color: '#FFF', fontSize: 16, fontWeight: 'bold' },
  alertBannerSub: { color: 'rgba(255,255,255,0.8)', fontSize: 12 },
  bottomPanel: { position: 'absolute', bottom: 0, left: 0, right: 0, zIndex: 10 },
  bottomGradient: { paddingHorizontal: 20, paddingBottom: 20, paddingTop: 30 },
  etaRow: { flexDirection: 'row', justifyContent: 'space-around', backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 16, padding: 16, marginBottom: 12 },
  etaCard: { alignItems: 'center', gap: 4 },
  etaValue: { color: '#FFF', fontSize: 18, fontWeight: 'bold' },
  etaLabel: { color: '#888', fontSize: 11 },
  etaDivider: { width: 1, backgroundColor: 'rgba(255,255,255,0.15)' },
  destName: { color: '#CCC', fontSize: 13, marginBottom: 12, textAlign: 'center' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 12 },
  loadingText: { color: '#4FC3F7', fontSize: 14 },
  startBtn: { borderRadius: 18, overflow: 'hidden', marginBottom: 14 },
  stopBtn: { borderRadius: 18, overflow: 'hidden', marginBottom: 14 },
  startBtnGrad: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 12, padding: 18 },
  startBtnText: { color: '#FFF', fontSize: 16, fontWeight: 'bold', letterSpacing: 1 },
  girlAvatarMarker: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FF1744',
    borderWidth: 3,
    borderColor: '#FFF',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
  },
  copAvatarMarker: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#3B82F6',
    borderWidth: 3,
    borderColor: '#FFF',
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
  },
  avatarEmoji: {
    fontSize: 22,
  },
  destMarker: { backgroundColor: '#1E90FF', padding: 8, borderRadius: 20 },
  zoneMarker: { width: 32, height: 32, borderRadius: 16, justifyContent: 'center', alignItems: 'center' },
  zoneMarkerText: { fontSize: 16 },
  dangerBadge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, gap: 4, borderWidth: 1 },
  dangerBadgeActive: { backgroundColor: '#FF1744', borderColor: '#FFF' },
  dangerBadgeDim: { backgroundColor: '#607D8B', borderColor: 'rgba(255,255,255,0.5)' },
  dangerBadgeText: { color: '#FFF', fontSize: 12, fontWeight: 'bold' }
});
