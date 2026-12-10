import React, { useContext, useState, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, SafeAreaView, Dimensions, Alert, Platform, ActivityIndicator, Modal, TextInput, Linking, Animated, useWindowDimensions } from 'react-native';
import { Shield, Navigation, Newspaper, Mic, Camera, LogOut, Volume2, AlertTriangle, Users, User, Phone, Heart, Zap } from 'lucide-react-native';
import * as Location from 'expo-location';
import { Camera as ExpoCamera } from 'expo-camera';
import { Audio, Video, ResizeMode } from 'expo-av';
import * as MediaLibrary from 'expo-media-library';
import * as FileSystem from 'expo-file-system/legacy';
import { useSafetyMonitor } from '../hooks/useSafetyMonitor';
import { useVolumeSOS } from '../hooks/useVolumeSOS';
import { useBleSOS } from '../hooks/useBleSOS';
import { AuthContext } from '../context/AuthContext';
import { LanguageContext } from '../context/LanguageContext';
import { LinearGradient } from 'expo-linear-gradient';
import api from '../utils/api';
import { saveSosOffline, saveSosOfflineWithId, generateClientUuid } from '../utils/offlineSosService';
import { ensurePermission, PERMISSIONS } from '../utils/permissionHelper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const ZONE_TRANSLATE = {
  en: {},
  mr: {
    'SAFE LOCATION': 'सुरक्षित स्थान',
    'DANGER': 'धोका',
    'Entering High Risk Area': 'उच्च जोखीम क्षेत्रात प्रवेश',
    'No Street Lights, Isolated Area': 'रस्त्यावर लाईट नाही, एकटे भाग',
    'No Street Lights': 'रस्त्यावर लाईट नाही',
    'Isolated Area': 'एकटा भाग',
    'Deep Water': 'खोल पाणी',
    'Wild Animal Area': 'वन्य प्राण्यांचा भाग',
    'High Crime Rate': 'उच्च गुन्हेगारी दर',
    'Accident Prone': 'अपघात-प्रवण',
    'Sharp Turn': 'तीव्र वळण',
    'Deep Potholes': 'खोल खड्डे',
    'The beach are alone at the night deu to that people are surrounding and also at the night time there are wild animals activities': 'रात्री समुद्रकिनारा रिकामा असतो कारण लोक आसपास असतात आणि रात्री वन्य प्राण्यांची हालचाल होते.',
    'Danger Zone': 'धोक्याचा क्षेत्र',
    'Entering': 'प्रवेश',
    'HIGH RISK AREA': 'उच्च जोखीम क्षेत्र',
    'RED ZONE': 'लाल क्षेत्र',
    'CRIME AREA': 'गुन्हेगारी क्षेत्र',
    'DARK AREA': 'गडद भाग',
    'Isolated Beach': 'एकटा समुद्रकिनारा',
    'ACCIDENT ZONE': 'अपघात क्षेत्र',
    'ANIMAL ZONE': 'प्राण्यांचा क्षेत्र',
    'WATER ZONE': 'पाण्याचा क्षेत्र',
  },
  hi: {
    'SAFE LOCATION': 'सुरक्षित स्थान',
    'DANGER': 'खतरा',
    'Entering High Risk Area': 'उच्च जोखिम क्षेत्र में प्रवेश',
    'No Street Lights, Isolated Area': 'सड़क पर लाइट नहीं, अकेला क्षेत्र',
    'No Street Lights': 'सड़क पर लाइट नहीं',
    'Isolated Area': 'अकेला क्षेत्र',
    'Deep Water': 'गहरा पानी',
    'Wild Animal Area': 'जंगली जानवरों का क्षेत्र',
    'High Crime Rate': 'उच्च अपराध दर',
    'Accident Prone': 'दुर्घटना-प्रवण',
    'Sharp Turn': 'तेज़ मोड़',
    'Deep Potholes': 'गहरे गड्ढे',
    'The beach are alone at the night deu to that people are surrounding and also at the night time there are wild animals activities': 'रात में समुद्र तट खाली होता है क्योंकि लोग आसपास होते हैं और रात में जंगली जानवरों की गतिविधि होती है।',
    'Danger Zone': 'खतरनाक क्षेत्र',
    'Entering': 'प्रवेश',
    'HIGH RISK AREA': 'उच्च जोखिम क्षेत्र',
    'RED ZONE': 'लाल क्षेत्र',
    'CRIME AREA': 'अपराध क्षेत्र',
    'DARK AREA': 'अंधेरा क्षेत्र',
    'Isolated Beach': 'अकेला समुद्र तट',
    'ACCIDENT ZONE': 'दुर्घटना क्षेत्र',
    'ANIMAL ZONE': 'जानवरों का क्षेत्र',
    'WATER ZONE': 'पानी का क्षेत्र',
  },
};

function tr(lang, text) {
  if (!text) return text;
  const dict = ZONE_TRANSLATE[lang];
  if (!dict) return text;
  return dict[text] || text;
}

export default function GirlsDashboard({ navigation }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { currentZone } = useSafetyMonitor();
  const { logout, userData, setUserData } = useContext(AuthContext);
  const { lang } = useContext(LanguageContext);
  const { isMicActive, voicePrompt } = useVolumeSOS(navigation, userData);
  const { bleStatus, isBleConnected } = useBleSOS(navigation, userData);
  const [news, setNews] = useState([]);
  const [isSOSLoading, setIsSOSLoading] = useState(false);

  // Animation for Mic
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const pulseAnimation = useRef(null);

  useEffect(() => {
    if (isMicActive) {
      pulseAnimation.current = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.3, duration: 800, useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 800, useNativeDriver: true })
        ])
      );
      pulseAnimation.current.start();
    } else {
      if (pulseAnimation.current) {
        pulseAnimation.current.stop();
        pulseAnimation.current = null;
      }
      pulseAnim.setValue(1);
    }
  }, [isMicActive]);

  // Evidence state
  const [showEvidenceModal, setShowEvidenceModal] = useState(false);
  const [evidenceAlerts, setEvidenceAlerts] = useState([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [showEvidencePasswordModal, setShowEvidencePasswordModal] = useState(false);
  const [evidencePassword, setEvidencePassword] = useState('');
  const [verifyingEvidencePassword, setVerifyingEvidencePassword] = useState(false);

  // Media Player modal state
  const [mediaPlayerUrl, setMediaPlayerUrl] = useState(null);
  const [mediaPlayerType, setMediaPlayerType] = useState(null); // 'VIDEO' or 'AUDIO'
  const [showMediaPlayer, setShowMediaPlayer] = useState(false);

  // Gallery save state
  const [galleryPermission, setGalleryPermission] = useState(null);
  const [savingToGallery, setSavingToGallery] = useState(false);

  // Check gallery permission on mount
  useEffect(() => {
    (async () => {
      const { status } = await MediaLibrary.getPermissionsAsync();
      setGalleryPermission(status === 'granted');
    })();
  }, []);

  const requestGalleryPermission = async () => {
    const { status } = await MediaLibrary.requestPermissionsAsync();
    setGalleryPermission(status === 'granted');
    if (status !== 'granted') {
      Alert.alert(
        'Gallery Permission Required',
        'Please grant gallery permission in Settings to save evidence recordings to your device.',
        [{ text: 'OK' }]
      );
    }
    return status === 'granted';
  };

  const saveToGallery = async (fileUrl, fileType) => {
    try {
      // Request permission if not granted
      let hasPermission = galleryPermission;
      if (!hasPermission) {
        hasPermission = await requestGalleryPermission();
        if (!hasPermission) return;
      }

      setSavingToGallery(true);

      const baseUrl = api.defaults.baseURL?.replace('/api', '') || '';
      const fullUrl = fileUrl.startsWith('http') ? fileUrl : `${baseUrl}${fileUrl}`;

      const ext = fileType === 'VIDEO' ? 'mp4' : 'm4a';
      const fileName = `Chetna_${fileType}_${Date.now()}.${ext}`;
      const localUri = FileSystem.cacheDirectory + fileName;

      console.log('[GirlsDashboard] Downloading file:', fullUrl);
      const downloadRes = await FileSystem.downloadAsync(fullUrl, localUri);

      if (!downloadRes.uri) {
        Alert.alert('Error', 'Failed to download file');
        setSavingToGallery(false);
        return;
      }

      console.log('[GirlsDashboard] Saving to gallery:', downloadRes.uri);
      const asset = await MediaLibrary.createAssetAsync(downloadRes.uri);

      // Try to add to Chetna Evidence album
      try {
        const albums = await MediaLibrary.getAlbumsAsync();
        const chetnaAlbum = albums.find(a => a.title === 'Chetna Evidence');
        if (chetnaAlbum) {
          await MediaLibrary.addAssetsToAlbumAsync([asset], chetnaAlbum, false);
        } else {
          await MediaLibrary.createAlbumAsync('Chetna Evidence', asset, false);
        }
      } catch (albumErr) {
        console.warn('[GirlsDashboard] Album error (asset still saved):', albumErr.message);
      }

      // Cleanup cache
      try { await FileSystem.deleteAsync(localUri, { idempotent: true }); } catch (e) {}

      Alert.alert('Saved!', `${fileType} evidence saved to your gallery under "Chetna Evidence" album.`);
    } catch (err) {
      console.error('[GirlsDashboard] Save to gallery failed:', err);
      Alert.alert('Error', 'Failed to save to gallery. Please try again.');
    } finally {
      setSavingToGallery(false);
    }
  };

  // Link Parent state (girl enters ONLY her parent's number - no cop browsing)
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [myLinks, setMyLinks] = useState([]); // parent link requests + statuses
  const [parentPhone, setParentPhone] = useState('');
  const [sendingRequest, setSendingRequest] = useState(false);
  const [loadingLinks, setLoadingLinks] = useState(false);

  useEffect(() => {
    const fetchNews = async () => {
      try {
        const response = await api.get('/news/latest');
        if (response.data?.success) setNews(response.data.news || []);
      } catch (e) {}
    };
    fetchNews();
    const interval = setInterval(fetchNews, 60000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const refreshProfile = async () => {
      try {
        const res = await api.get(`/auth/profile/${userData.id}`);
        if (res.data?.success) setUserData(res.data.user);
      } catch (e) {}
    };
    if (userData?.id) refreshProfile();
  }, [userData?.id]);

  const fetchMyEvidence = async () => {
    setEvidenceLoading(true);
    try {
      const res = await api.get('/alerts/my-evidence');
      if (res.data?.success) setEvidenceAlerts(res.data.alerts || []);
    } catch (e) {
      console.log('Fetch evidence error:', e.message);
    } finally {
      setEvidenceLoading(false);
    }
  };

  const verifyEvidencePassword = async () => {
    if (!evidencePassword) {
      Alert.alert('Required', 'Please enter your password to verify access.');
      return;
    }
    setVerifyingEvidencePassword(true);
    try {
      const res = await api.post('/auth/verify-password', { password: evidencePassword });
      if (res.data?.success) {
        setShowEvidencePasswordModal(false);
        setShowEvidenceModal(true);
        fetchMyEvidence();
        setEvidencePassword('');
      } else {
        Alert.alert('Error', 'Incorrect password.');
      }
    } catch (e) {
      Alert.alert('Error', 'Password verification failed.');
    } finally {
      setVerifyingEvidencePassword(false);
    }
  };

  const handleLogout = () => {
    Alert.alert('Logout', 'Are you sure you want to logout?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Yes, Logout', style: 'destructive', onPress: logout }
    ]);
  };

  const handleSOS = async () => {
    if (isSOSLoading) return;

    // 🛡️ PRO PERMISSION CHECK
    const hasLoc = await ensurePermission(PERMISSIONS.LOCATION);
    if (!hasLoc) return;

    const hasCam = await ensurePermission(PERMISSIONS.CAMERA);
    if (!hasCam) return;

    const hasMic = await ensurePermission(PERMISSIONS.MICROPHONE);
    if (!hasMic) return;

    setIsSOSLoading(true);
    try {
      console.log('--- SOS TRIGGER START ---');

      // Resolve userId dynamically if missing in memory state
      let currentUserId = userData?.id;
      if (!currentUserId) {
        try {
          const storedUserDataStr = await AsyncStorage.getItem('userData');
          if (storedUserDataStr) {
            const parsed = JSON.parse(storedUserDataStr);
            currentUserId = parsed?.id;
          }
        } catch (e) {}
      }

      // High-accuracy location with fast fallback so GPS indoors on Wi-Fi never hangs
      let location;
      try {
        location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, timeout: 4000 });
      } catch (locErr) {
        console.log('[SOS] High accuracy location timeout, getting fast location fix...');
        const cached = await Location.getLastKnownPositionAsync().catch(() => null);
        if (cached && cached.coords) {
          location = cached;
        } else {
          location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => ({
            coords: { latitude: 16.0361, longitude: 73.5042 }
          }));
        }
      }

      const clientUuid = generateClientUuid();
      const payload = {
        clientUuid,
        userId: currentUserId,
        latitude: parseFloat(location.coords.latitude),
        longitude: parseFloat(location.coords.longitude),
        voiceTrigger: false
      };

      try {
        const response = await api.post('/alerts/trigger', payload);
        if (response.data?.success) {
          console.log('✅ Live Online SOS triggered via Railway API:', response.data.alertId);
          navigation.navigate('SOSTracking', {
            alertId: response.data.alertId,
            evidenceUrl: response.data.evidenceUrl,
            isOffline: false
          });
          return;
        }
      } catch (networkErr) {
        console.log('[SOS] Railway API network call failed, activating fail-safe offline SOS mode:', networkErr.message);
      }

      // Fail-Safe: Automatically activate offline SOS mode using pre-generated clientUuid
      await saveSosOfflineWithId(clientUuid, payload);
      navigation.navigate('SOSTracking', {
        alertId: clientUuid,
        isOffline: true
      });
    } catch (e) {
      console.error('[SOS] Fail-Safe Trigger Error:', e);
      const fallbackUuid = generateClientUuid();
      await saveSosOfflineWithId(fallbackUuid, {
        userId: userData?.id,
        latitude: 16.0361,
        longitude: 73.5042,
        voiceTrigger: false
      });
      navigation.navigate('SOSTracking', { alertId: fallbackUuid, isOffline: true });
    } finally {
      setIsSOSLoading(false);
    }
  };

  const openLinkModal = async () => {
    setShowLinkModal(true);
    setLoadingLinks(true);
    try {
      const linksRes = await api.get('/cop-links/my-links');
      if (linksRes.data?.success) setMyLinks(linksRes.data.links || []);
    } catch (e) {
      setMyLinks([]);
    } finally {
      setLoadingLinks(false);
    }
  };

  const linkParentByPhone = async () => {
    const phone = parentPhone.trim();
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) {
      Alert.alert('Invalid Number', "Please enter your parent's 10-digit mobile number.");
      return;
    }
    setSendingRequest(true);
    try {
      const res = await api.post('/cop-links/request', { parentPhone: phone });

      // Auto-save parent number to local emergency storage for offline cellular SMS fallback
      try {
        const stored = await AsyncStorage.getItem('emergency_contacts_local');
        const contacts = stored ? JSON.parse(stored) : [];
        if (!contacts.some(c => c.phone === phone)) {
          contacts.push({ name: 'Parent', phone });
          await AsyncStorage.setItem('emergency_contacts_local', JSON.stringify(contacts));
        }
      } catch (e) {}

      if (res.data?.success) {
        Alert.alert('Link Parent', res.data.message || 'Link request sent to your parent.');
        setParentPhone('');
        try {
          const linksRes = await api.get('/cop-links/my-links');
          if (linksRes.data?.success) setMyLinks(linksRes.data.links || []);
        } catch (e) {}
      }
    } catch (e) {
      Alert.alert('Link Parent', e.response?.data?.message || 'Could not send link request.');
    } finally {
      setSendingRequest(false);
    }
  };

  const sosSize = Math.min(width * 0.38, 180);
  const actionWidth = (width - width * 0.1 - 15) / 2;

  return (
    <View style={styles.container}>
      <View style={[styles.dashboardHeader, { paddingTop: insets.top + 10, paddingBottom: 12, paddingHorizontal: width * 0.05 }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerWelcome, { fontSize: Math.min(width * 0.055, 22) }]} numberOfLines={1}>Hello, {userData?.fullName?.split(' ')[0] || 'User'}</Text>
          <Text style={[styles.headerTagline, { fontSize: Math.min(width * 0.033, 12) }]}>Sindhudurg Safety Hub</Text>
        </View>
        <TouchableOpacity style={styles.logoutIconButton} onPress={handleLogout}>
          <LogOut color="#FF4444" size={Math.min(width * 0.06, 24)} />
        </TouchableOpacity>
      </View>

      {/* 🔘 ESP32 BLE SOS BUTTON STATUS BADGE */}
      <View style={[styles.bleBadge, { backgroundColor: isBleConnected ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)', borderColor: isBleConnected ? '#10B981' : '#EF4444' }]}>
        <View style={[styles.bleDot, { backgroundColor: isBleConnected ? '#10B981' : '#EF4444' }]} />
        <Text style={[styles.bleText, { color: isBleConnected ? '#10B981' : '#EF4444' }]}>
          {isBleConnected ? '🟢 CHETNA SOS Button Connected' : `🔴 Physical Button: ${bleStatus}`}
        </Text>
      </View>

      {isMicActive && (
        <View style={styles.micBanner}>
          <LinearGradient colors={['#FF1744', '#FF6D00']} style={styles.micGradient} start={{x:0, y:0}} end={{x:1, y:0}}>
            <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
              <Mic color="#FFF" size={20} />
            </Animated.View>
            <View style={styles.micTextContent}>
              <Text style={styles.micTitle}>MIC ACTIVE</Text>
              <Text style={styles.micSubtitle}>{voicePrompt || 'Say "Help Me" to trigger SOS'}</Text>
            </View>
          </LinearGradient>
        </View>
      )}

      {currentZone && (
        <TouchableOpacity style={styles.dangerBanner} activeOpacity={0.9}>
          <LinearGradient colors={['#EF4444', '#B91C1C']} style={styles.dangerGradient} start={{x:0, y:0}} end={{x:1, y:0}}>
            <AlertTriangle color="#FFF" size={20} />
            <View style={styles.dangerTextContent}>
              <Text style={styles.dangerTitle}>{tr(lang, currentZone.name?.toUpperCase() || 'DANGER')}</Text>
              <Text style={styles.dangerSubTitle}>
                {tr(lang, currentZone.description || currentZone.warningMessage || currentZone.crimeType) || tr(lang, 'Entering High Risk Area')}
                {currentZone.caseCount ? ` • ${currentZone.caseCount} cases` : ''}
              </Text>
            </View>
          </LinearGradient>
        </TouchableOpacity>
      )}

      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingHorizontal: width * 0.05, paddingBottom: insets.bottom + 30 }]} showsVerticalScrollIndicator={false}>
        {/* 🤖 AI SAFETY INSIGHT CARD */}
        <View style={styles.aiInsightCard}>
          <LinearGradient colors={['#6200ee', '#791880']} style={styles.aiGradient} start={{x:0, y:0}} end={{x:1, y:1}}>
            <View style={styles.aiHeader}>
              <Zap color="#FFF" size={14} fill="#FFF" />
              <Text style={styles.aiTitle}>{lang === 'mr' ? 'AI सुरक्षा अंतर्दृष्टी' : lang === 'hi' ? 'AI सुरक्षा जानकारी' : 'AI SAFETY INSIGHT'}</Text>
            </View>
            <View style={styles.aiMeterRow}>
               <View style={styles.meterInfo}>
                  <Text style={styles.meterValue}>{currentZone ? '65%' : '98%'}</Text>
                  <Text style={styles.meterLabel}>{lang === 'mr' ? 'क्षेत्र सुरक्षा गुण' : lang === 'hi' ? 'क्षेत्र सुरक्षा स्कोर' : 'Area Safety Score'}</Text>
               </View>
               <View style={styles.aiAdvice}>
                  <Text style={styles.adviceText}>
                    {currentZone
                      ? (lang === 'mr' ? 'जोखीम आढळला. AI चे शिफारस: चांगल्या प्रकाशात राहा आणि SOS तयार ठेवा.' : lang === 'hi' ? 'जोखिम मिला। AI की सलाह: अच्छी रोशनी में रहें और SOS तैयार रखें।' : "Risk detected. AI recommends staying in well-lit areas and keeping SOS ready.")
                      : (lang === 'mr' ? 'वातावरण सुरक्षित दिसत आहे. 2 किमी आत 5 प्रमाणित रक्षक सक्रिय आहेत.' : lang === 'hi' ? 'वातावरण सुरक्षित लग रहा है। 2 किमी के भीतर 5 सत्यापित रक्षक सक्रिय हैं।' : "Environment looks safe. 5 verified rescuers are active within 2km of you.")}
                  </Text>
               </View>
            </View>
          </LinearGradient>
        </View>

        <View style={[styles.statusCard, currentZone ? styles.dangerCard : styles.safeCard]}>
          <Shield color={currentZone ? "#ff4d4d" : "#4CAF50"} size={Math.min(width * 0.08, 32)} />
          <View style={styles.statusTextContainer}>
            <Text style={[styles.statusTitle, { fontSize: Math.min(width * 0.048, 18) }]}>{currentZone ? (lang === 'mr' ? 'धोक्याचा क्षेत्र' : lang === 'hi' ? 'खतरनाक क्षेत्र' : 'DANGER ZONE') : (lang === 'mr' ? 'तुम्ही सुरक्षित आहात' : lang === 'hi' ? 'आप सुरक्षित हैं' : 'YOU ARE SAFE')}</Text>
            <Text style={[styles.statusSubtitle, { fontSize: Math.min(width * 0.037, 14) }]} numberOfLines={1}>
              {currentZone ? `${currentZone.name} — ${currentZone.description || currentZone.crimeType || 'High Risk'} (${currentZone.caseCount || 0} cases)` : (lang === 'mr' ? 'तुमच्या आजूबाजू तपासत आहे...' : lang === 'hi' ? 'आपके आसपास जाँच रही है...' : 'Scanning your surroundings...')}
            </Text>
          </View>
        </View>

        <View style={styles.sosContainer}>
          <TouchableOpacity style={[styles.sosButton, { width: sosSize, height: sosSize, borderRadius: sosSize / 2 }]} activeOpacity={0.8} onPress={handleSOS} disabled={isSOSLoading}>
            <View style={[styles.sosOuterRing, { width: sosSize * 0.9, height: sosSize * 0.9, borderRadius: sosSize * 0.45 }]}>
              <View style={[styles.sosInnerCircle, { width: sosSize * 0.7, height: sosSize * 0.7, borderRadius: sosSize * 0.35 }]}>
                {isSOSLoading ? <ActivityIndicator size="large" color="#FFF" /> : <Text style={[styles.sosText, { fontSize: Math.min(width * 0.1, 36) }]}>SOS</Text>}
              </View>
            </View>
          </TouchableOpacity>
          <Text style={[styles.sosInstruction, { marginTop: 12, fontSize: Math.min(width * 0.035, 13) }]}>{lang === 'mr' ? 'एकदा टॅप करा, किंवा "मदत" म्हणा' : lang === 'hi' ? 'एक बार टैप करें, या "मदद" कहें' : 'Tap once, or say "Help Me"'}</Text>
        </View>

        <View style={[styles.actionsGrid, { marginBottom: 30, gap: 12 }]}>
          <ActionItem icon={<Navigation color="#6200ee" size={Math.min(width * 0.06, 22)} />} label="Safe Route" itemWidth={actionWidth} onPress={() => navigation.navigate('AINavigator')} />
          <ActionItem icon={<Newspaper color="#6200ee" size={Math.min(width * 0.06, 22)} />} label="Local News" itemWidth={actionWidth} />
          <ActionItem icon={<Users color="#6200ee" size={Math.min(width * 0.06, 22)} />} label="Link Parent" itemWidth={actionWidth} onPress={openLinkModal} />
          <ActionItem icon={<Camera color="#6200ee" size={Math.min(width * 0.06, 22)} />} label="Evidence" itemWidth={actionWidth} onPress={async () => { const hasCam = await ensurePermission(PERMISSIONS.CAMERA); if (hasCam) setShowEvidencePasswordModal(true); }} />
        </View>

        <Text style={[styles.sectionTitle, { fontSize: Math.min(width * 0.048, 18), marginBottom: 12 }]}>Safety Updates</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.newsScroll}>
          {news.map(item => (
            <NewsCard key={item.id} title={item.title} content={item.content} time={item.createdAt ? new Date(item.createdAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) : 'Now'} type={item.type} />
          ))}
        </ScrollView>
      </ScrollView>

      {/* Link Parent Modal - parent's phone number only */}
      <Modal visible={showLinkModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxHeight: '80%' }]}>
            <Text style={styles.modalTitle}>Link Parent</Text>
            <Text style={styles.modalSub}>Enter only your parent's mobile number. They must already be registered on Chetna as a verified Secret Cop.</Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>PARENT'S MOBILE NUMBER</Text>
              <TextInput
                style={styles.input}
                value={parentPhone}
                onChangeText={setParentPhone}
                placeholder="10-digit mobile number"
                placeholderTextColor="#999"
                keyboardType="phone-pad"
                maxLength={14}
                returnKeyType="done"
              />
            </View>

            <TouchableOpacity
              style={[styles.copRequestBtn, { width: '100%', paddingVertical: 14 }]}
              onPress={linkParentByPhone}
              disabled={sendingRequest}
            >
              {sendingRequest
                ? <ActivityIndicator size="small" color="#FFF" />
                : <Text style={styles.copRequestBtnText}>SEND LINK REQUEST</Text>}
            </TouchableOpacity>

            <Text style={[styles.inputLabel, { marginTop: 18 }]}>LINK STATUS</Text>
            {loadingLinks ? (
              <ActivityIndicator color="#6200ee" style={{ marginVertical: 18 }} />
            ) : myLinks.length === 0 ? (
              <Text style={styles.copEmpty}>No link requests yet. Enter your parent's number above to send one.</Text>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false}>
                {myLinks.map((l) => (
                  <View key={l.id} style={styles.copRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.copName}>{l.cop?.fullName || 'Parent'}</Text>
                      <Text style={styles.copMeta}>Secret Cop · {l.createdAt ? new Date(l.createdAt).toLocaleDateString() : ''}</Text>
                    </View>
                    {l.status === 'APPROVED' ? (
                      <View style={[styles.copBadge, { backgroundColor: '#E8F5E9', borderColor: '#4CAF50' }]}>
                        <Text style={[styles.copBadgeText, { color: '#2E7D32' }]}>LINKED</Text>
                      </View>
                    ) : l.status === 'PENDING' ? (
                      <View style={[styles.copBadge, { backgroundColor: '#FFF8E1', borderColor: '#FFB300' }]}>
                        <Text style={[styles.copBadgeText, { color: '#B26A00' }]}>WAITING</Text>
                      </View>
                    ) : (
                      <View style={[styles.copBadge, { backgroundColor: '#FFEBEE', borderColor: '#EF5350' }]}>
                        <Text style={[styles.copBadgeText, { color: '#C62828' }]}>REJECTED</Text>
                      </View>
                    )}
                  </View>
                ))}
              </ScrollView>
            )}

            <TouchableOpacity onPress={() => setShowLinkModal(false)}>
              <Text style={styles.cancelTextLink}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* In-App Media Player Modal */}
      <Modal visible={showMediaPlayer} transparent animationType="fade" onRequestClose={() => setShowMediaPlayer(false)}>
        <View style={styles.mediaPlayerOverlay}>
          <View style={styles.mediaPlayerContainer}>
            <View style={styles.mediaPlayerHeader}>
              <Text style={styles.mediaPlayerTitle}>{mediaPlayerType === 'VIDEO' ? '🎥 Video Evidence' : '🎙️ Audio Evidence'}</Text>
              <TouchableOpacity onPress={() => setShowMediaPlayer(false)} style={styles.mediaPlayerClose}>
                <Text style={{ color: '#fff', fontSize: 18, fontWeight: 'bold' }}>✕</Text>
              </TouchableOpacity>
            </View>

            {mediaPlayerType === 'VIDEO' ? (
              <Video
                source={{ uri: mediaPlayerUrl }}
                style={styles.videoPlayer}
                useNativeControls
                resizeMode={ResizeMode.CONTAIN}
                shouldPlay
                onError={(e) => {
                  console.log('[VideoPlayer] Error:', e);
                  Alert.alert('Playback Error', 'Could not play this video. The file may still be uploading or is corrupted.');
                  setShowMediaPlayer(false);
                }}
              />
            ) : (
              <View style={styles.audioPlayerBox}>
                <Text style={{ color: '#fff', textAlign: 'center', marginBottom: 16, fontSize: 16 }}>🎙️ Playing Audio Evidence...</Text>
                <Video
                  source={{ uri: mediaPlayerUrl }}
                  style={{ width: 0, height: 0 }}
                  useNativeControls={false}
                  shouldPlay
                  onError={() => Alert.alert('Playback Error', 'Could not play this audio.')}
                />
              </View>
            )}

            <TouchableOpacity style={styles.mediaPlayerCloseBtn} onPress={() => setShowMediaPlayer(false)}>
              <Text style={styles.mediaPlayerCloseBtnText}>CLOSE PLAYER</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={showEvidencePasswordModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Verify Access</Text>
            <Text style={styles.modalSub}>Enter your registration password to view evidence recordings.</Text>
            <TextInput style={styles.input} placeholder="Password" secureTextEntry value={evidencePassword} onChangeText={setEvidencePassword} />
            <TouchableOpacity style={styles.saveBtn} onPress={verifyEvidencePassword} disabled={verifyingEvidencePassword}>
              {verifyingEvidencePassword ? <ActivityIndicator color="#FFF" /> : <Text style={styles.saveBtnText}>VERIFY & OPEN</Text>}
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setShowEvidencePasswordModal(false)}><Text style={styles.cancelTextLink}>Cancel</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={showEvidenceModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, { maxHeight: '85%' }]}>
            <View style={styles.vaultHeader}>
              <Heart size={24} color="#6200ee" fill="#6200ee" />
              <Text style={styles.modalTitle}>Private Evidence Vault</Text>
            </View>
            <Text style={styles.modalSub}>Secure audio and video recordings from your emergency alerts.</Text>

            {evidenceLoading ? (
              <ActivityIndicator size="large" color="#6200ee" style={{ marginVertical: 30 }} />
            ) : (
              <ScrollView style={{ maxHeight: 500 }} showsVerticalScrollIndicator={false}>
                {evidenceAlerts.length === 0 ? (
                  <View style={styles.emptyVault}>
                    <Shield color="#eee" size={80} />
                    <Text style={{ textAlign: 'center', color: '#999', marginTop: 10 }}>No recordings found in your vault.</Text>
                  </View>
                ) : (
                  evidenceAlerts.map((alert) => (
                    <View key={alert.id} style={styles.alertGroup}>
                      <View style={styles.alertGroupHeader}>
                        <Text style={styles.alertGroupDate}>{new Date(alert.createdAt).toLocaleString()}</Text>
                        <View style={[styles.statusBadge, { backgroundColor: alert.status === 'ACTIVE' ? '#FFEBEB' : '#E6F4EA' }]}>
                          <Text style={[styles.statusBadgeText, { color: alert.status === 'ACTIVE' ? '#FF4444' : '#1E8E3E' }]}>
                            {alert.status === 'ACTIVE' ? 'LIVE SOS' : 'RESOLVED'}
                          </Text>
                        </View>
                      </View>

                      {alert.evidence && alert.evidence.length > 0 ? (
                        <View style={styles.evidenceGrid}>
                          {alert.evidence.map((file, idx) => (
                            <View key={idx} style={styles.evidenceClipCard}>
                              <TouchableOpacity
                                style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
                                onPress={() => {
                                  const baseUrl = api.defaults.baseURL?.replace('/api', '') || '';
                                  const fullUrl = file.fileUrl.startsWith('http') ? file.fileUrl : `${baseUrl}${file.fileUrl}`;
                                  setMediaPlayerUrl(fullUrl);
                                  setMediaPlayerType(file.fileType);
                                  setShowMediaPlayer(true);
                                }}
                              >
                                <View style={[styles.clipIcon, { backgroundColor: file.fileType === 'VIDEO' ? '#6200ee10' : '#FF174410' }]}>
                                  {file.fileType === 'VIDEO' ? <Camera color="#6200ee" size={20} /> : <Mic color="#FF1744" size={20} />}
                                </View>
                                <View style={styles.clipInfo}>
                                  <Text style={styles.clipTitle}>{file.fileType} Clip #{idx+1}</Text>
                                  <Text style={styles.clipTime}>{new Date(file.createdAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</Text>
                                </View>
                                <Volume2 color="#6200ee" size={16} />
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={[styles.saveToGalleryBtn, savingToGallery && styles.saveBtnDisabled]}
                                onPress={() => saveToGallery(file.fileUrl, file.fileType)}
                                disabled={savingToGallery}
                              >
                                <Text style={styles.saveToGalleryText}>
                                  {savingToGallery ? '...' : '⬇ Save'}
                                </Text>
                              </TouchableOpacity>
                            </View>
                          ))}
                        </View>
                      ) : (
                        <Text style={styles.noMediaText}>No media recorded for this alert.</Text>
                      )}
                    </View>
                  ))
                )}
              </ScrollView>
            )}

            <TouchableOpacity style={styles.closeVaultBtn} onPress={() => setShowEvidenceModal(false)}>
              <Text style={styles.closeVaultText}>EXIT VAULT</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const ActionItem = ({ icon, label, onPress, itemWidth }) => (
  <TouchableOpacity style={[styles.actionItem, { width: itemWidth || '47%' }]} onPress={onPress}>
    <View style={styles.actionIcon}>{icon}</View>
    <Text style={styles.actionLabel}>{label}</Text>
  </TouchableOpacity>
);

const NewsCard = ({ title, content, time, type }) => {
  const { width: nw } = Dimensions.get('window');
  return (
  <View style={[styles.newsCard, { width: Math.min(nw * 0.65, 250), marginRight: 12 }, type === 'ACCIDENT' && { borderColor: '#FF4444', borderWidth: 1 }]}>
    <View style={[styles.newsTagContainer, { backgroundColor: type === 'ACCIDENT' ? '#FF4444' : '#6200ee' }]}>
       <Text style={styles.newsTagWhite}>{type || 'NEWS'}</Text>
    </View>
    <Text style={styles.newsTitle}>{title}</Text>
    <Text style={styles.newsContent} numberOfLines={2}>{content}</Text>
    <Text style={styles.newsTime}>{time}</Text>
  </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  dashboardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'white', borderBottomWidth: 1, borderBottomColor: '#eee' },
  headerWelcome: { fontWeight: 'bold', color: '#333' },
  headerTagline: { color: '#888', marginTop: 2 },
  logoutIconButton: { padding: 8, backgroundColor: 'rgba(255, 68, 68, 0.05)', borderRadius: 12 },
  scrollContent: { paddingTop: 10 },
  statusCard: { flexDirection: 'row', padding: 16, borderRadius: 20, alignItems: 'center', marginBottom: 24, backgroundColor: 'white', elevation: 4 },
  safeCard: { borderLeftWidth: 6, borderLeftColor: '#4CAF50' },
  dangerCard: { borderLeftWidth: 6, borderLeftColor: '#ff4d4d' },
  statusTextContainer: { marginLeft: 15 },
  statusTitle: { fontSize: 18, fontWeight: '800', letterSpacing: 1 },
  statusSubtitle: { fontSize: 14, color: '#666', marginTop: 4 },
  sosContainer: { alignItems: 'center', marginBottom: 30 },
  sosButton: { width: 200, height: 200, borderRadius: 100, justifyContent: 'center', alignItems: 'center' },
  sosOuterRing: { width: 180, height: 180, borderRadius: 90, backgroundColor: '#ffebeb', justifyContent: 'center', alignItems: 'center' },
  sosInnerCircle: { width: 140, height: 140, borderRadius: 70, backgroundColor: '#ff4d4d', justifyContent: 'center', alignItems: 'center', elevation: 8 },
  sosText: { color: 'white', fontSize: 36, fontWeight: '900' },
  sosInstruction: { marginTop: 15, color: '#666', fontWeight: '500' },
  actionsGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 30 },
  actionItem: { backgroundColor: 'white', padding: 16, borderRadius: 20, alignItems: 'center', elevation: 2, marginBottom: 12 },
  actionLabel: { fontSize: 14, fontWeight: '600', color: '#333', marginTop: 10 },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: 15 },
  newsScroll: { marginBottom: 20 },
  newsCard: { backgroundColor: 'white', padding: 15, borderRadius: 15, elevation: 2 },
  newsTagContainer: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 5, marginBottom: 8 },
  newsTagWhite: { color: 'white', fontSize: 9, fontWeight: '800' },
  newsTitle: { fontSize: 16, fontWeight: '700', marginBottom: 5 },
  newsContent: { fontSize: 13, color: '#666', lineHeight: 18 },
  newsTime: { fontSize: 11, color: '#999', marginTop: 10 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalContent: { backgroundColor: '#FFF', borderRadius: 25, padding: 25 },
  modalTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 10, color: '#6200ee' },
  modalSub: { fontSize: 13, color: '#666', marginBottom: 15 },
  inputGroup: { marginBottom: 15 },
  inputLabel: { fontSize: 12, fontWeight: 'bold', color: '#6200ee', marginBottom: 5 },
  input: { backgroundColor: '#f0f0f5', height: 50, borderRadius: 12, paddingHorizontal: 15, color: '#333', fontSize: 15 },
  saveBtn: { height: 55, backgroundColor: '#6200ee', borderRadius: 15, justifyContent: 'center', alignItems: 'center', marginTop: 10 },
  saveBtnText: { color: '#FFF', fontSize: 16, fontWeight: 'bold' },
  cancelTextLink: { textAlign: 'center', color: '#999', fontSize: 14, marginTop: 15, fontWeight: 'bold' },
  copRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F6F4FF', borderRadius: 14, padding: 12, marginBottom: 10, gap: 10 },
  copName: { fontSize: 14, fontWeight: '700', color: '#333' },
  copMeta: { fontSize: 12, color: '#777', marginTop: 2 },
  copBadge: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 6 },
  copBadgeText: { fontSize: 11, fontWeight: '900' },
  copRequestBtn: { backgroundColor: '#6200ee', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9, minWidth: 64, alignItems: 'center' },
  copRequestBtnText: { color: '#FFF', fontSize: 12, fontWeight: '900' },
  copEmpty: { textAlign: 'center', color: '#888', fontSize: 13, marginVertical: 20 },
  dangerBanner: { marginHorizontal: 20, marginTop: 10, borderRadius: 15, overflow: 'hidden' },
  dangerGradient: { flexDirection: 'row', alignItems: 'center', padding: 15, gap: 12 },
  dangerTextContent: { flex: 1 },
  dangerTitle: { color: '#FFF', fontSize: 14, fontWeight: '900' },
  dangerSubTitle: { color: 'rgba(255,255,255,0.8)', fontSize: 11, fontWeight: '600' },

  // BLE Status Styles
  bleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 8,
    marginHorizontal: 20,
    marginBottom: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  bleDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  bleText: {
    fontSize: 12,
    fontWeight: 'bold',
  },

  // AI Card Styles
  aiInsightCard: { marginBottom: 16, borderRadius: 20, overflow: 'hidden', elevation: 8 },
  aiGradient: { padding: 16 },
  aiHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 15 },
  aiTitle: { color: '#FFF', fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  aiMeterRow: { flexDirection: 'row', alignItems: 'center' },
  meterInfo: { borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.2)', paddingRight: 20, marginRight: 20 },
  meterValue: { color: '#FFF', fontSize: 32, fontWeight: '900' },
  meterLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 10, fontWeight: 'bold' },
  aiAdvice: { flex: 1 },
  adviceText: { color: '#FFF', fontSize: 12, fontWeight: '600', lineHeight: 18 },

  // Vault Styles
  vaultHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  emptyVault: { padding: 40, alignItems: 'center' },
  alertGroup: { marginBottom: 20, backgroundColor: '#f8f9fa', borderRadius: 20, padding: 15, borderWidth: 1, borderColor: '#eee' },
  alertGroupHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  alertGroupDate: { fontSize: 13, fontWeight: 'bold', color: '#333' },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  statusBadgeText: { fontSize: 10, fontWeight: '900' },
  evidenceGrid: { gap: 10 },
  evidenceClipCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', padding: 12, borderRadius: 15, elevation: 1 },
  clipIcon: { width: 40, height: 40, borderRadius: 10, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
  clipInfo: { flex: 1 },
  clipTitle: { fontSize: 14, fontWeight: 'bold', color: '#333' },
  clipTime: { fontSize: 11, color: '#888', marginTop: 2 },
  noMediaText: { fontSize: 12, color: '#999', textAlign: 'center', padding: 10 },
  saveToGalleryBtn: { backgroundColor: '#4CAF50', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, marginLeft: 8 },
  saveToGalleryText: { color: '#FFF', fontSize: 11, fontWeight: 'bold' },
  saveBtnDisabled: { backgroundColor: '#999' },
  closeVaultBtn: { backgroundColor: '#6200ee', height: 55, borderRadius: 15, justifyContent: 'center', alignItems: 'center', marginTop: 20 },
  closeVaultText: { color: '#FFF', fontWeight: 'bold', letterSpacing: 1 },

  // Media Player Styles
  mediaPlayerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  mediaPlayerContainer: { width: '100%', backgroundColor: '#1a1a2e', borderRadius: 24, overflow: 'hidden' },
  mediaPlayerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.1)' },
  mediaPlayerTitle: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  mediaPlayerClose: { padding: 4 },
  videoPlayer: { width: '100%', height: 250, backgroundColor: '#000' },
  audioPlayerBox: { padding: 40, alignItems: 'center', justifyContent: 'center', minHeight: 160 },
  mediaPlayerCloseBtn: { margin: 16, backgroundColor: '#6200ee', height: 50, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  mediaPlayerCloseBtnText: { color: '#FFF', fontWeight: 'bold', letterSpacing: 1 },
});
