import React, { useState, useEffect, useContext, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, SafeAreaView, ScrollView, Modal, TextInput, Alert, ActivityIndicator, Share, Dimensions, Linking, AppState } from 'react-native';
import { Shield, Users, Clock, CheckCircle, XCircle, Share2, MapPin, Camera as CameraIcon, WifiOff, Upload, CloudUpload } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import api from '../utils/api';
import { AuthContext } from '../context/AuthContext';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system/legacy';
import * as Location from 'expo-location';
import { queueLocation, queueMedia, attemptSync } from '../utils/offlineSync';
import { saveEvidenceOffline, syncPendingSos, getSosStatus, onSosStatusChange, sendOfflineCellularSms } from '../utils/offlineSosService';
import { isOnline, onConnectivityChange } from '../utils/networkService';

const { width } = Dimensions.get('window');

export default function SOSTrackingScreen({ route, navigation }) {
  const { alertId, evidenceUrl, isOffline } = route.params;
  const { userData } = useContext(AuthContext);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();

  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cancelModal, setCancelModal] = useState(false);
  const [password, setPassword] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [elapsed, setElapsed] = useState('00:00');

  // Offline sync status
  const [syncStatus, setSyncStatus] = useState(isOffline ? 'pending' : 'synced');
  const [isNetworkOnline, setIsNetworkOnline] = useState(isOnline());
  const [serverAlertId, setServerAlertId] = useState(isOffline ? null : alertId);

  // Recording states
  const [isRecording, setIsRecording] = useState(false);
  const cameraRef = useRef(null);
  const [cameraKey, setCameraKey] = useState(0); // bump to force-remount a dead camera
  const consecutiveVideoErrors = useRef(0);
  const isTracking = useRef(true);
  const videoLoopRef = useRef(false);
  const isRecordingRef = useRef(false);
  // Permissions resolved asynchronously — the loops must read the CURRENT
  // value via ref, not a stale closure from the render that started them.
  const permRef = useRef({ camera: false, mic: false });

  useEffect(() => {
    permRef.current = { camera: !!cameraPermission?.granted, mic: !!micPermission?.granted };
  }, [cameraPermission?.granted, micPermission?.granted]);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ── Evidence event log (visible on screen — no more guessing) ──
  const [evLog, setEvLog] = useState([]);
  const pushLog = (msg) => {
    const t = new Date().toLocaleTimeString();
    setEvLog(prev => [`${t}  ${msg}`, ...prev].slice(0, 8));
  };

  // ── Mic mutex ─────────────────────────────────────────────
  // Android allows only ONE active microphone client. The audio loop held
  // the mic for 30s while camera.recordAsync also tried to capture audio →
  // camera recording failed forever (audio saved, video never did).
  // The two loops now take turns holding the mic.
  const micOwner = useRef(null);
  const permWarned = useRef(false);

  const acquireMic = async (me) => {
    while (micOwner.current && micOwner.current !== me) {
      if (!isTracking.current) return false;
      await sleep(400);
    }
    if (!isTracking.current) return false;
    micOwner.current = me;
    return true;
  };
  const releaseMic = (me) => {
    if (micOwner.current === me) micOwner.current = null;
  };

  const fetchStats = async () => {
    // If offline alert hasn't synced yet, don't try to fetch stats
    if (isOffline && !serverAlertId) {
      setLoading(false);
      return;
    }

    try {
      const id = serverAlertId || alertId;
      const res = await api.get(`/alerts/stats/${id}`);
      if (res.data.success) {
        setStats(res.data);
        if (res.data.status === 'RESOLVED') {
          stopAllTracking();
          navigation.goBack();
          Alert.alert("SOS Resolved", "Your emergency alert has been closed.");
        }
      }
    } catch (e) {
      console.log('Stats Fetch Error');
    } finally {
      setLoading(false);
    }
  };

  // Listen for sync status changes from offlineSosService
  useEffect(() => {
    if (!isOffline) return;

    const unsubStatus = onSosStatusChange((changedAlertId, status) => {
      if (changedAlertId === alertId) {
        setSyncStatus(status);
        if (status === 'synced') {
          // Alert synced — get the server ID and start fetching stats
          getSosStatus(alertId).then((local) => {
            if (local?.serverAlertId) {
              setServerAlertId(local.serverAlertId);
            }
          });
        }
      }
    });

    const unsubNetwork = onConnectivityChange((online) => {
      setIsNetworkOnline(online);
      if (online) {
        // Network restored — trigger sync
        syncPendingSos();
      }
    });

    // Trigger fresh connectivity check and sync immediately on mount
    syncPendingSos();

    getSosStatus(alertId).then((local) => {
      if (local) {
        setSyncStatus(local.syncStatus);
        if (local.serverAlertId) setServerAlertId(local.serverAlertId);
      }
    });

    return () => {
      unsubStatus();
      unsubNetwork();
    };
  }, [isOffline, alertId]);

  // Trigger Cellular SMS window AFTER rendering offline status
  const smsTriggeredRef = useRef(false);
  useEffect(() => {
    if (isOffline && (syncStatus === 'pending' || syncStatus === 'failed') && !smsTriggeredRef.current) {
      smsTriggeredRef.current = true;
      setTimeout(() => {
        sendOfflineCellularSms(
          stats?.latitude || 16.0361,
          stats?.longitude || 73.5042,
          userData?.fullName || 'Someone'
        ).catch(e => console.log('[SOSTracking] Offline SMS Dispatch Error:', e));
      }, 800);
    }
  }, [isOffline, syncStatus, stats]);

  const stopAllTracking = () => {
    isTracking.current = false;
    if (cameraRef.current && isRecordingRef.current) {
      try { cameraRef.current.stopRecording(); } catch (e) {}
    }
    const activeAudio = audioRecording.current;
    if (activeAudio) {
      audioRecording.current = null;
      // Save the PARTIAL in-progress clip instead of discarding it — it is
      // evidence of the incident up to the moment SOS stopped.
      (async () => {
        try {
          await activeAudio.stopAndUnloadAsync();
          const uri = activeAudio.getURI();
          console.log('[SOS] Partial audio preserved:', uri);
          if (uri) {
            if (isOffline) await saveEvidenceOffline(alertId, uri, 'AUDIO');
            else await queueMedia(serverAlertId || alertId, uri, 'AUDIO');
          }
        } catch (e) {}
      })();
    }
    Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
    // Flush any evidence/locations still sitting in the upload queue
    attemptSync().catch(() => {});
  };

  // Continuous Video Recording Loop
  //
  // Hardened against every way Android video recording can silently die
  // (verified against expo-camera's native ExpoCameraView.kt):
  //  1. `recordAsync()` can REJECT every cycle if the mic is still held by
  //     expo-av or the CameraX recorder went stale → self-heal by remounting
  //     the CameraView after 3 consecutive failures.
  //  2. The native promise only resolves on VideoRecordEvent.Finalize — if
  //     Finalize never fires, the old code awaited FOREVER (loop frozen, mic
  //     held, audio starved). A 35s watchdog now forces a stop.
  //  3. recordAsync() returns undefined (no crash) when the inner native ref
  //     isn't attached — detected and logged instead of silently skipping.
  //  4. A stale 28s stopTimer used to leak on the error path and kill the
  //     NEXT clip early — timers are now always cleared.
  const startContinuousVideo = async () => {
    if (videoLoopRef.current || !isTracking.current) return;
    videoLoopRef.current = true;

    while (isTracking.current) {
      if (!cameraRef.current || !permRef.current.camera || !permRef.current.mic) {
        console.log('[SOS] Camera or Mic permission not granted, or ref missing');
        if (!permWarned.current) {
          permWarned.current = true;
          pushLog('⚠ Camera/mic permission missing — video paused (tap ALLOW below)');
        }
        await sleep(2000);
        continue;
      }
      permWarned.current = false;

      // Hold the mic exclusively while the camera records — otherwise the
      // audio loop's AudioRecord makes recordAsync fail every time.
      if (!(await acquireMic('video'))) break;

      let video = null;
      let stopTimer = null;
      let watchdogTimer = null;
      try {
        console.log('[SOS] Starting video clip...');
        pushLog('🎥 Starting video clip…');
        setIsRecording(true);
        isRecordingRef.current = true;

        // Brief warm-up delay for native camera encoder pipe
        await sleep(500);

        // 480p + 30-second duration video clip
        const recPromise = cameraRef.current.recordAsync({
          maxDuration: 30,
          maxFileSize: 30 * 1024 * 1024,
        });

        if (!recPromise || typeof recPromise.then !== 'function') {
          pushLog('⚠ Camera not ready — retrying');
          await sleep(1500);
          continue;
        }

        // Soft stop at 30s + hard watchdog at 38s
        stopTimer = setTimeout(() => {
          try { cameraRef.current?.stopRecording(); } catch (e) {}
        }, 30000);
        const TIMEOUT = '__TIMEOUT__';
        video = await Promise.race([
          recPromise,
          new Promise((res) => { watchdogTimer = setTimeout(() => res(TIMEOUT), 38000); }),
        ]);
        if (video === TIMEOUT) {
          video = null;
          recPromise.catch(() => {}); // swallow the late native settle
          try { cameraRef.current?.stopRecording(); } catch (e) {}
          await sleep(1000);
          continue;
        }
        if (!video || !video.uri) {
          console.warn('[SOS] Camera returned no file, retrying...');
          await sleep(1000);
          continue;
        }
        console.log('[SOS] Video clip finished:', video.uri);
      } catch (err) {
        console.error('[SOS] Video recording error:', err.message);
        pushLog(`❌ Video error: ${err.message}`);
        consecutiveVideoErrors.current += 1;
        if (consecutiveVideoErrors.current >= 3) {
          consecutiveVideoErrors.current = 0;
          pushLog('🔄 Camera unresponsive — remounting…');
          try { cameraRef.current?.stopRecording(); } catch (e) {}
          setCameraKey((k) => k + 1); // force fresh native camera + recorder
          await sleep(2500);
        }
      } finally {
        if (stopTimer) clearTimeout(stopTimer);
        if (watchdogTimer) clearTimeout(watchdogTimer);
        releaseMic('video');
        setIsRecording(false);
        isRecordingRef.current = false;
      }

      if (video && video.uri) {
        consecutiveVideoErrors.current = 0;
        try {
          // CRITICAL: Wait for file to be fully written to disk
          await waitForFileReady(video.uri);
          let sizeNote = '';
          try {
            const info = await FileSystem.getInfoAsync(video.uri);
            if (info.exists) sizeNote = ` (${(info.size / (1024 * 1024)).toFixed(1)} MB)`;
          } catch (e) {}
          pushLog(`📼 Clip ready${sizeNote} — uploading…`);
          if (isOffline) {
            await saveEvidenceOffline(alertId, video.uri, 'VIDEO');
            pushLog('📴 Video clip saved on phone (offline queue)');
          } else {
            const ok = await queueMedia(serverAlertId || alertId, video.uri, 'VIDEO');
            pushLog(ok ? '✅ Video clip uploaded to evidence vault' : '⏳ Video upload queued — will retry');
          }
        } catch (e) {
          pushLog(`❌ Video save failed: ${e.message}`);
        }
      }

      if (isTracking.current) await sleep(video ? 2000 : 5000);
    }

    videoLoopRef.current = false;
    console.log('[SOS] Video loop stopped');
  };

  // Ensure file is fully written before uploading
  const waitForFileReady = async (uri) => {
    // Simple delay — expo-camera recordAsync promise resolves when recording stops,
    // but the OS may still be flushing the file. 3 seconds is safe for 28s clips.
    console.log('[SOS] Waiting for file to flush to disk...');
    await new Promise(r => setTimeout(r, 3000));
    console.log('[SOS] File should be ready:', uri);
  };

  // Continuous Audio Recording Loop
  const audioRecording = useRef(null);
  const audioLoopRef = useRef(false);

  const startContinuousAudio = async () => {
    if (audioLoopRef.current || !isTracking.current) return;
    audioLoopRef.current = true;

    while (isTracking.current) {
      // Take turns with the camera for the microphone (see mic mutex above)
      if (!(await acquireMic('audio'))) break;

      try {
        console.log('[SOS] Starting 30s audio clip...');
        pushLog('🎙️ Recording audio clip…');
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: true,
          playsInSilentModeIOS: true,
        });

        const { recording } = await Audio.Recording.createAsync(
          Audio.RecordingOptionsPresets.HIGH_QUALITY
        );

        audioRecording.current = recording;

        // Record for 30 seconds
        await sleep(30000);

        if (audioRecording.current) {
          await audioRecording.current.stopAndUnloadAsync();
          const uri = audioRecording.current.getURI();
          audioRecording.current = null;
          // Free the mic BEFORE the slow upload so the video loop can start
          // its next clip while this audio file is still being sent.
          releaseMic('audio');
          console.log('[SOS] Audio clip finished:', uri);
          if (uri) {
            if (isOffline) {
              await saveEvidenceOffline(alertId, uri, 'AUDIO');
              pushLog('📴 Audio clip saved on phone (offline queue)');
            } else {
              const ok = await queueMedia(serverAlertId || alertId, uri, 'AUDIO');
              pushLog(ok ? '✅ Audio clip uploaded to evidence vault' : '⏳ Audio upload queued — will retry');
              attemptSync();
            }
          }
        }

        // Release audio session before next recording
        await Audio.setAudioModeAsync({ allowsRecordingIOS: false });
        if (isTracking.current) await sleep(1000);
      } catch (err) {
        console.error('[SOS] Audio recording error:', err.message);
        pushLog(`❌ Audio error: ${err.message}`);
        audioRecording.current = null;
        await Audio.setAudioModeAsync({ allowsRecordingIOS: false }).catch(() => {});
        if (isTracking.current) await sleep(5000);
      } finally {
        releaseMic('audio');
      }
    }

    audioLoopRef.current = false;
    console.log('[SOS] Audio loop stopped');
  };

  // Location Tracking Loop
  const startLocationLoop = async () => {
    if (!isTracking.current) return;

    try {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const targetId = serverAlertId || alertId;
      if (!isOffline || serverAlertId) {
        await queueLocation(targetId, loc.coords.latitude, loc.coords.longitude);
      }
    } catch (e) {
      console.log('Location update failed');
    }

    if (isTracking.current) {
      setTimeout(startLocationLoop, 10000); // Update location every 10s
    }
  };

  useEffect(() => {
    const getPerms = async () => {
      if (!cameraPermission?.granted) await requestCameraPermission();
      if (!micPermission?.granted) await requestMicPermission();
    };
    getPerms();

    isTracking.current = true;
    fetchStats();
    startLocationLoop();
    startContinuousVideo();
    setTimeout(() => {
      if (isTracking.current) startContinuousAudio();
    }, 5000);

    const statsInterval = setInterval(fetchStats, 5000);
    const syncInterval = setInterval(attemptSync, 15000);

    // For offline alerts, also try syncing the SOS itself periodically
    let offlineSyncInterval = null;
    if (isOffline) {
      offlineSyncInterval = setInterval(() => {
        syncPendingSos();
      }, 20000);
    }

    return () => {
      stopAllTracking();
      clearInterval(statsInterval);
      clearInterval(syncInterval);
      if (offlineSyncInterval) clearInterval(offlineSyncInterval);
    };
  }, [isOffline, serverAlertId]);

  // Android releases the camera when the app is backgrounded (pocket, screen
  // off). On return, resume the preview and kick the video loop in case it
  // stalled while backgrounded.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && isTracking.current) {
        pushLog('📱 App foregrounded — resuming camera');
        try { cameraRef.current?.resumePreview?.(); } catch (e) {}
        startContinuousVideo(); // guarded — no-op if the loop is already alive
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!stats) return;
    const timer = setInterval(() => {
      const start = new Date(stats.createdAt);
      const now = new Date();
      const diff = Math.floor((now - start) / 1000);
      const mins = Math.floor(diff / 60).toString().padStart(2, '0');
      const secs = (diff % 60).toString().padStart(2, '0');
      setElapsed(`${mins}:${secs}`);
    }, 1000);
    return () => clearInterval(timer);
  }, [stats]);

  const handleCancel = async () => {
    if (!password) return Alert.alert("Required", "Please enter password to verify cancellation.");
    setCancelling(true);
    try {
      const res = await api.post('/alerts/resolve', { alertId, password });
      if (res.data.success) {
        stopAllTracking();
        setCancelModal(false);
        navigation.goBack();
        Alert.alert("SOS Cancelled", "Stay safe!");
      }
    } catch (e) {
      Alert.alert("Error", e.response?.data?.message || "Verification failed");
    } finally {
      setCancelling(false);
    }
  };

  const handleShareLink = async () => {
    try {
      const loc = await Location.getCurrentPositionAsync({});
      const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${loc.coords.latitude},${loc.coords.longitude}`;
      await Share.share({
        message: `I am in an emergency! My live location: ${mapsUrl}`,
      });
    } catch (err) {
      console.log(err);
    }
  };

  if (loading) return <View style={styles.centered}><ActivityIndicator size="large" color="#FF4444" /></View>;

  // Sync status banner content
  const getSyncBanner = () => {
    if (!isOffline && syncStatus === 'synced') return null;

    const banners = {
      pending: {
        icon: <WifiOff size={18} color="#FFF" />,
        bg: '#F59E0B',
        text: '⚠️ SOS saved on phone — waiting for internet'
      },
      syncing: {
        icon: <CloudUpload size={18} color="#FFF" />,
        bg: '#3B82F6',
        text: '🔄 Syncing SOS to server...'
      },
      synced: {
        icon: <CheckCircle size={18} color="#FFF" />,
        bg: '#10B981',
        text: '✅ SOS sent to server — Secret Cops notified'
      },
      failed: {
        icon: <XCircle size={18} color="#FFF" />,
        bg: '#EF4444',
        text: '❌ Sync failed — will retry automatically'
      }
    };

    const banner = banners[syncStatus] || banners.pending;
    return (
      <View style={[styles.syncBanner, { backgroundColor: banner.bg }]}>
        {banner.icon}
        <Text style={styles.syncBannerText}>{banner.text}</Text>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <LinearGradient colors={['#FF4B2B', '#FF416C']} style={styles.header}>
        <View style={styles.headerTop}>
          <Shield color="#FFF" size={32} />
          <Text style={styles.headerTitle}>SOS ACTIVE</Text>
        </View>
        <Text style={styles.timerText}>{elapsed}</Text>
        <Text style={styles.timerSub}>Time since activation</Text>
      </LinearGradient>

      {/* Offline/Sync Status Banner */}
      {getSyncBanner()}

      {/* Offline info card — shown ONLY while alert is unsynced */}
      {isOffline && syncStatus !== 'synced' && (
        <View style={styles.offlineInfoCard}>
          <Text style={styles.offlineInfoTitle}>📱 Offline Mode</Text>
          <Text style={styles.offlineInfoText}>
            Your SOS is saved safely on this phone. Evidence is being recorded.
            When internet is available, everything will be sent to Secret Cops automatically.
          </Text>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Continuous Camera Feed (Used for recording) */}
        <View style={styles.cameraContainer}>
          <CameraView
            key={cameraKey}
            ref={cameraRef}
            style={styles.camera}
            facing="back"
            mode="video"
            videoQuality="480p"
            videoBitrate={1200000}
            onCameraReady={() => {
              console.log('[SOS] Camera Ready. Starting loop...');
              pushLog('📷 Camera ready');
              startContinuousVideo();
            }}
            onMountError={(e) => {
              pushLog(`❌ Camera mount error: ${e?.message || 'unknown'}`);
              setCameraKey((k) => k + 1);
            }}
          />
          <View style={styles.recBadge}>
            <View style={[styles.recDot, { backgroundColor: !cameraPermission?.granted ? '#F59E0B' : isRecording ? '#FF4444' : '#999' }]} />
            <Text style={styles.recText}>
              {!cameraPermission?.granted
                ? 'CAMERA PERMISSION NEEDED'
                : isRecording
                  ? 'RECORDING EVIDENCE'
                  : 'STARTING CAMERA…'}
            </Text>
          </View>
          {cameraPermission && !cameraPermission.granted && (
            <TouchableOpacity
              style={styles.permBtn}
              onPress={async () => {
                if (cameraPermission.canAskAgain) {
                  pushLog('Requesting camera permission…');
                  const res = await requestCameraPermission();
                  pushLog(res?.granted ? '✅ Camera permission granted' : '❌ Camera permission denied');
                } else {
                  await Linking.openSettings();
                }
              }}
            >
              <Text style={styles.permBtnText}>{cameraPermission.canAskAgain ? 'ALLOW CAMERA ACCESS' : 'OPEN SETTINGS'}</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Live evidence log — shows exactly what saved/uploaded/failed */}
        {evLog.length > 0 && (
          <View style={styles.evLogBox}>
            {evLog.map((line, i) => (
              <Text key={i} numberOfLines={1} style={[styles.evLogText, i === 0 && styles.evLogTextNew]}>{line}</Text>
            ))}
          </View>
        )}

        <View style={styles.statGrid}>
          <StatBox icon={<Users color="#FF4444" />} label="Notified" value={stats?.notifiedCount} />
          <StatBox icon={<CheckCircle color="#10B981" />} label="Responders" value={stats?.acceptedCount} />
        </View>

        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>Privacy Protection</Text>
          <Text style={styles.infoText}>
            Continuous 15-second video clips are being saved to your private Evidence Vault.
            Parents and responders can only see your location, not your recordings.
          </Text>
        </View>

        <Text style={styles.sectionTitle}>Live Status</Text>
        {stats?.responders?.length > 0 ? (
          stats.responders.map((r, i) => (
            <View key={i} style={styles.responderCard}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{(r.name || 'Volunteer')[0]}</Text>
              </View>
              <View style={{ flex: 1, marginLeft: 15 }}>
                <Text style={styles.responderName}>{r.name}</Text>
                <Text style={styles.responderStatus}>Accepted • Heading to you</Text>
              </View>
              <Clock size={16} color="#666" />
              <Text style={styles.etaText}>~5 min</Text>
            </View>
          ))
        ) : (
          <View style={styles.searchingBox}>
            <ActivityIndicator color="#FF4444" />
            <Text style={styles.searchingText}>Waiting for nearby Secret Cops to accept...</Text>
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity style={styles.shareBtn} onPress={handleShareLink}>
          <Share2 color="#666" size={20} />
          <Text style={styles.shareBtnText}>Share Location Link</Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.cancelBtn} onPress={() => setCancelModal(true)}>
          <XCircle color="#FF4444" size={20} />
          <Text style={styles.cancelBtnText}>CANCEL SOS</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={cancelModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Cancel Emergency?</Text>
            <Text style={styles.modalSub}>Enter your registered password to confirm you are safe.</Text>
            <TextInput
              style={styles.input}
              placeholder="Enter Password"
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />
            <TouchableOpacity style={styles.confirmBtn} onPress={handleCancel} disabled={cancelling}>
              {cancelling ? <ActivityIndicator color="#FFF" /> : <Text style={styles.confirmText}>VERIFY & CANCEL</Text>}
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setCancelModal(false)}>
              <Text style={styles.backLink}>Back to Safety Dashboard</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const StatBox = ({ icon, label, value }) => (
  <View style={styles.statBox}>
    {icon}
    <Text style={styles.statValue}>{value}</Text>
    <Text style={styles.statLabel}>{label}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFF' },
  header: { padding: 40, alignItems: 'center', borderBottomLeftRadius: 30, borderBottomRightRadius: 30 },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 15 },
  headerTitle: { color: '#FFF', fontSize: 24, fontWeight: '900' },
  timerText: { color: '#FFF', fontSize: Math.min(width * 0.12, 48), fontWeight: 'bold' },
  timerSub: { color: 'rgba(255,255,255,0.8)', fontSize: 12 },
  scrollContent: { padding: 20 },
  cameraContainer: { width: '100%', height: 200, backgroundColor: '#000', borderRadius: 20, overflow: 'hidden', marginBottom: 20 },
  camera: { flex: 1 },
  recBadge: { position: 'absolute', top: 15, left: 15, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 8 },
  recDot: { width: 8, height: 8, borderRadius: 4 },
  recText: { color: '#FFF', fontSize: 10, fontWeight: 'bold' },
  permBtn: { position: 'absolute', bottom: 15, alignSelf: 'center', backgroundColor: '#FF9800', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12 },
  permBtnText: { color: '#FFF', fontWeight: '900', fontSize: 13 },
  evLogBox: { backgroundColor: '#101820', borderRadius: 12, padding: 12, marginBottom: 16, gap: 4 },
  evLogText: { color: '#8899AA', fontSize: 11, fontFamily: 'monospace' },
  evLogTextNew: { color: '#4FC3F7', fontWeight: 'bold' },
  statGrid: { flexDirection: 'row', gap: 15, marginBottom: 20 },
  statBox: { flex: 1, backgroundColor: '#F8F9FA', padding: 20, borderRadius: 20, alignItems: 'center', borderWidth: 1, borderColor: '#EEE' },
  statValue: { fontSize: 24, fontWeight: 'bold', marginVertical: 5 },
  statLabel: { fontSize: 11, color: '#666', fontWeight: 'bold' },
  infoCard: { backgroundColor: '#F0F7FF', padding: 15, borderRadius: 15, marginBottom: 20, borderWidth: 1, borderColor: '#D0E5FF' },
  infoTitle: { fontSize: 14, fontWeight: 'bold', color: '#0056B3', marginBottom: 5 },
  infoText: { fontSize: 12, color: '#444', lineHeight: 18 },
  sectionTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 15 },
  responderCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF', padding: 15, borderRadius: 18, marginBottom: 10, borderWidth: 1, borderColor: '#EEE' },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#FF444420', justifyContent: 'center', alignItems: 'center' },
  avatarText: { color: '#FF4444', fontWeight: 'bold' },
  responderName: { fontWeight: 'bold', fontSize: 15 },
  responderStatus: { color: '#10B981', fontSize: 12 },
  etaText: { marginLeft: 5, fontWeight: 'bold', color: '#666' },
  searchingBox: { padding: 30, alignItems: 'center', gap: 10 },
  searchingText: { color: '#888', textAlign: 'center' },
  footer: { padding: 20, borderTopWidth: 1, borderTopColor: '#EEE', gap: 10 },
  shareBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, height: 50, borderRadius: 15, backgroundColor: '#F0F0F0' },
  shareBtnText: { color: '#666', fontWeight: 'bold' },
  cancelBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, height: 55, borderRadius: 15, borderWidth: 2, borderColor: '#FF4444' },
  cancelBtnText: { color: '#FF4444', fontWeight: '900' },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  syncBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 15 },
  syncBannerText: { color: '#FFF', fontSize: 13, fontWeight: '700', textAlign: 'center' },
  offlineInfoCard: { margin: 15, marginBottom: 0, backgroundColor: '#FFFBEB', padding: 15, borderRadius: 15, borderWidth: 1, borderColor: '#FDE68A' },
  offlineInfoTitle: { fontSize: 14, fontWeight: 'bold', color: '#92400E', marginBottom: 5 },
  offlineInfoText: { fontSize: 12, color: '#78350F', lineHeight: 18 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'center', padding: 25 },
  modalContent: { backgroundColor: '#FFF', borderRadius: 25, padding: 30, alignItems: 'center' },
  modalTitle: { fontSize: 22, fontWeight: 'bold', marginBottom: 10 },
  modalSub: { textAlign: 'center', color: '#666', marginBottom: 20 },
  input: { width: '100%', height: 55, backgroundColor: '#F0F0F0', borderRadius: 12, paddingHorizontal: 20, marginBottom: 20 },
  confirmBtn: { width: '100%', height: 55, backgroundColor: '#FF4444', borderRadius: 15, justifyContent: 'center', alignItems: 'center', marginBottom: 15 },
  confirmText: { color: '#FFF', fontWeight: 'bold' },
  backLink: { color: '#888', fontWeight: '600' }
});
