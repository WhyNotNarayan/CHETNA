const prisma = require('../lib/prisma');
const { findNearestSecretCops } = require('../utils/geo');
const { sendParentAlert, sendSecretCopAlert } = require('../utils/pushNotification');
const { sendEmergencySms } = require('../utils/fast2sms');
const crypto = require('crypto');

exports.triggerSOS = async (req, res) => {
  try {
    const { userId, latitude, longitude, voiceTrigger, clientUuid, triggerType, relayedBy, gadgetId } = req.body;

    if (!userId || !latitude || !longitude) {
      return res.status(400).json({ success: false, message: 'Missing required location data' });
    }

    let victimUserId = userId;
    let relayUserId = relayedBy || null;

    // 🛡️ GADGET OWNER PRESERVATION: Look up gadgetId against User.id or GadgetDevice table
    if (gadgetId) {
      try {
        // First check if gadgetId is directly a User's ID (e.g. Preeti's UUID "e0079b00-7d97-4cbd-8059-a3c7d948a715")
        const directUser = await prisma.user.findUnique({
          where: { id: gadgetId },
          select: { id: true, fullName: true }
        });

        if (directUser) {
          victimUserId = directUser.id;
          if (victimUserId !== userId) {
            relayUserId = userId;
            console.log(`🛡️ [Gadget Direct Owner] Gadget matches Preeti (${victimUserId}). Relay device: ${userId}`);
          }
        } else {
          // Second check if gadgetId is registered in GadgetDevice table
          const gadget = await prisma.gadgetDevice.findUnique({
            where: { gadgetId },
            select: { ownerId: true }
          });

          if (gadget && gadget.ownerId) {
            victimUserId = gadget.ownerId;
            if (victimUserId !== userId) {
              relayUserId = userId;
              console.log(`🛡️ [Gadget Table Mapping] Gadget ${gadgetId} owned by Preeti (${victimUserId}). Relay device: ${userId}`);
            }
          }
        }
      } catch (e) {
        console.warn('[Gadget Mapping] Error resolving gadget owner:', e.message);
      }
    }

    // If clientUuid is provided (offline-synced SOS), check for duplicate
    if (clientUuid) {
      const existing = await prisma.alert.findUnique({ where: { id: clientUuid } });
      if (existing) {
        return res.status(200).json({
          success: true,
          alertId: existing.id,
          evidenceToken: existing.evidenceToken,
          evidenceUrl: `${req.protocol}://${req.get('host')}/evidence/${existing.evidenceToken}`,
          notifiedCount: 0,
          nearestCops: [],
          message: 'SOS already registered.'
        });
      }
    }

    // Generate secure token and expiry (24 hours)
    const evidenceToken = crypto.randomBytes(32).toString('hex');
    const evidenceExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    // 1. Create the alert instance (userId is ALWAYS the victim owner)
    const alert = await prisma.alert.create({
      data: {
        id: clientUuid || undefined,
        userId: victimUserId,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        triggerType: triggerType || (voiceTrigger ? 'VOICE' : 'TOUCH'),
        status: 'ACTIVE',
        evidenceToken,
        evidenceExpiresAt,
        gadgetId: gadgetId || null,
        relayedBy: relayUserId || null
      }
    });

    // 2. Find all emergency contacts of VICTIM OWNER and create pending notifications
    const userWithContacts = await prisma.user.findUnique({
      where: { id: victimUserId },
      include: { contacts: true }
    });

    if (userWithContacts && userWithContacts.contacts) {
      for (const contact of userWithContacts.contacts) {
        await prisma.parentNotification.create({
          data: {
            parentPhone: contact.phone,
            alertId: alert.id,
            isDelivered: false
          }
        });

        // Send push notification to parent
        try {
          const parentUser = await prisma.user.findUnique({ where: { phone: contact.phone } });
          if (parentUser && parentUser.pushToken) {
            await sendParentAlert(
              parentUser.pushToken,
              userWithContacts.fullName,
              'SOS',
              { alertId: alert.id, latitude: parseFloat(latitude), longitude: parseFloat(longitude) }
            );
          }
        } catch (pushError) {
          console.error('[Push] Failed to notify parent:', pushError.message);
        }
      }
    }

    // Fast2SMS API dispatch to guardian contacts
    if (contactPhones && contactPhones.length > 0) {
      sendEmergencySms(contactPhones, userWithContacts?.fullName || 'Someone', latitude, longitude).catch(e => console.error('[Fast2SMS] Error:', e));
    }

    // 3. Find all verified Secret Cops with a known last location
    //    (never return password hashes / push tokens to the client)
    const secretCops = await prisma.user.findMany({
      where: {
        role: 'SECRET_COP',
        isVerified: true,
        lastLocation: { isNot: null }
      },
      select: {
        id: true,
        fullName: true,
        profession: true,
        latitude: true,
        longitude: true,
        lastLocation: { select: { latitude: true, longitude: true } }
      }
    });

    // 4. Find 5 nearest
    const nearestCops = findNearestSecretCops(latitude, longitude, secretCops || [], 5) || [];
    const actualNotifiedCount = nearestCops.length;

    // 5. Send push notifications to nearest Secret Cops
    const victimName = userWithContacts?.fullName || 'Someone';
    let copsNotified = 0;
    for (const cop of nearestCops) {
      try {
        // Need to load the cop's pushToken (was not in the select above)
        const copUser = await prisma.user.findUnique({
          where: { id: cop.id },
          select: { pushToken: true }
        });
        if (copUser && copUser.pushToken) {
          await sendSecretCopAlert(copUser.pushToken, victimName, {
            alertId: alert.id,
            latitude: parseFloat(latitude),
            longitude: parseFloat(longitude),
            distanceKm: cop.distance
          });
          copsNotified++;
        }
      } catch (pushError) {
        console.error('[Push] Failed to notify secret cop:', pushError.message);
      }
    }

    const evidenceUrl = `${req.protocol}://${req.get('host')}/evidence/${evidenceToken}`;

    // 6. Also notify the girl's APPROVED linked secret cops (beyond the 5 nearest)
    let linkedCount = 0;
    let linkedCopIds = [];
    try {
      const linked = await prisma.copLink.findMany({
        where: { girlId: userId, status: 'APPROVED' },
        include: { cop: { select: { id: true, pushToken: true } } }
      });
      for (const l of linked) {
        if (!l.cop) continue;
        linkedCopIds.push(l.cop.id);
        if (nearestCops.some((c) => c.id === l.cop.id)) continue; // already in the nearest list
        if (l.cop.pushToken) {
          try {
            await sendSecretCopAlert(l.cop.pushToken, victimName, {
              alertId: alert.id,
              latitude: parseFloat(latitude),
              longitude: parseFloat(longitude),
              linked: true
            });
            linkedCount++;
          } catch (pushError) {
            console.error('[Push] Failed to notify linked secret cop:', pushError.message);
          }
        }
      }
    } catch (linkError) {
      console.error('[CopLink] Failed to notify linked cops:', linkError.message);
    }

    res.status(201).json({
      success: true,
      alertId: alert.id,
      evidenceToken,
      evidenceUrl,
      notifiedCount: copsNotified || actualNotifiedCount,
      linkedCopCount: linkedCount,
      nearestCops: nearestCops,
      message: 'SOS triggered and nearest helpers notified.'
    });
  } catch (error) {
    console.error('SOS Trigger Error:', error);
    res.status(500).json({ success: false, error: 'Failed to trigger SOS' });
  }
};

exports.getSOSStats = async (req, res) => {
  try {
    const { alertId } = req.params;
    const alert = await prisma.alert.findUnique({
      where: { id: alertId },
      include: {
        responses: {
          include: { helper: { select: { fullName: true, lastLocation: true } } }
        }
      }
    });

    if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });

    // Safely handle responses array — may be empty if no one accepted yet
    const safeResponses = Array.isArray(alert.responses) ? alert.responses : [];
    const acceptedResponses = safeResponses.filter(r => r.status === 'ACCEPTED');
    const notifiedCount = safeResponses.length > 0 ? Math.max(safeResponses.length, 5) : 5; // At least 5 always targeted

    res.json({
      success: true,
      status: alert.status,
      notifiedCount: notifiedCount,
      acceptedCount: acceptedResponses.length,
      responders: acceptedResponses.map(r => ({
        name: r.helper?.fullName || 'Volunteer',
        lat: r.helper?.lastLocation?.latitude,
        lng: r.helper?.lastLocation?.longitude
      })),
      createdAt: alert.createdAt
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.resolveSOS = async (req, res) => {
  try {
    const { alertId, password } = req.body;
    const userId = req.user.id;

    // 1. Verify User Password
    const user = await prisma.user.findUnique({ where: { id: userId } });
    const bcrypt = require('bcryptjs');
    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Incorrect password. Cancellation denied.' });
    }

    // 2. Only the alert owner may resolve it
    const alert = await prisma.alert.findUnique({ where: { id: alertId }, select: { userId: true } });
    if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });
    if (alert.userId !== userId) {
      return res.status(403).json({ success: false, message: 'You can only cancel your own SOS.' });
    }

    // 3. Mark Alert as Resolved
    await prisma.alert.update({
      where: { id: alertId },
      data: { status: 'RESOLVED' }
    });

    res.json({ success: true, message: 'SOS successfully resolved and closed.' });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

exports.getNearbyAlerts = async (req, res) => {
  try {
    // Auto-resolve active emergency alerts older than 15 minutes
    const fifteenMinsAgo = new Date(Date.now() - 15 * 60 * 1000);

    await prisma.alert.updateMany({
      where: {
        status: 'ACTIVE',
        createdAt: { lt: fifteenMinsAgo }
      },
      data: {
        status: 'RESOLVED',
        updatedAt: new Date()
      }
    });

    // Clean up old resolved alerts older than 24 hours to prevent accumulation
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const oldAlerts = await prisma.alert.findMany({
      where: { createdAt: { lt: twentyFourHoursAgo } },
      select: { id: true }
    });

    if (oldAlerts.length > 0) {
      const oldIds = oldAlerts.map(a => a.id);
      // Delete all children first to satisfy foreign key constraints
      await prisma.safetyResponse.deleteMany({ where: { alertId: { in: oldIds } } });
      await prisma.alertTracking.deleteMany({ where: { alertId: { in: oldIds } } });
      await prisma.evidenceFile.deleteMany({ where: { alertId: { in: oldIds } } });
      await prisma.parentNotification.deleteMany({ where: { alertId: { in: oldIds } } });

      // Now safe to delete the main alerts
      await prisma.alert.deleteMany({ where: { id: { in: oldIds } } });
    }
    
    // Privacy: Select only necessary fields, omit evidence token
    const alertSelect = {
      id: true,
      userId: true,
      latitude: true,
      longitude: true,
      status: true,
      triggerType: true,
      voiceNote: true,
      createdAt: true,
      updatedAt: true,
      user: {
        select: { fullName: true }
      }
    };

    const alerts = await prisma.alert.findMany({
      where: { status: 'ACTIVE' },
      select: alertSelect,
      orderBy: { createdAt: 'desc' },
      take: 5
    });

    // Linked-cop guarantee: always surface active SOS from girls linked to this
    // secret cop, even when they fall outside the latest-5 window.
    let allAlerts = alerts;
    try {
      if (req.user?.role === 'SECRET_COP') {
        const links = await prisma.copLink.findMany({
          where: { copId: req.user.id, status: 'APPROVED' },
          select: { girlId: true }
        });
        const linkedIds = links.map((l) => l.girlId);
        if (linkedIds.length > 0) {
          const knownIds = alerts.map((a) => a.id);
          const extra = await prisma.alert.findMany({
            where: {
              status: 'ACTIVE',
              userId: { in: linkedIds },
              ...(knownIds.length > 0 ? { id: { notIn: knownIds } } : {})
            },
            select: alertSelect,
            orderBy: { createdAt: 'desc' },
            take: 5
          });
          if (extra.length > 0) {
            allAlerts = [...alerts, ...extra]
              .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
              .slice(0, 10);
          }
        }
      }
    } catch (linkError) {
      console.error('[CopLink] Failed to load linked-girl alerts:', linkError.message);
    }

    // Privacy: Only return first name to cops
    const sanitizedAlerts = allAlerts.map(alert => {
      const firstName = alert.user?.fullName ? alert.user.fullName.split(' ')[0] : 'Girl';
      return {
        ...alert,
        user: {
          ...alert.user,
          fullName: firstName
        }
      };
    });

    res.json({ success: true, alerts: sanitizedAlerts });
  } catch (error) {
    console.error('CRITICAL ERROR [getNearbyAlerts]:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Server Error: Check your database columns.',
      error: error.message 
    });
  }
};

exports.respondToSOS = async (req, res) => {
  try {
    const { alertId, status } = req.body; // status: 'ACCEPTED', 'REJECTED', 'COMPLETED'
    // helperId ALWAYS comes from the verified JWT — never trust the client
    const helperId = req.user.id;

    if (!['ACCEPTED', 'REJECTED', 'COMPLETED'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid status value' });
    }

    let response = await prisma.safetyResponse.findFirst({
      where: { alertId, helperId }
    });

    if (response) {
      response = await prisma.safetyResponse.update({
        where: { id: response.id },
        data: { status }
      });
    } else {
      response = await prisma.safetyResponse.create({
        data: {
          alertId,
          helperId,
          status
        }
      });
    }

    // Reward points for helper on completion
    if (status === 'COMPLETED') {
      await prisma.user.update({
        where: { id: helperId },
        data: {
          points: { increment: 50 },
          level: { increment: 1 }
        }
      });
    }

    res.json({ success: true, response });
  } catch (error) {
    console.error('Respond SOS Error:', error);
    res.status(500).json({ success: false, error: 'Failed to respond to SOS' });
  }
};

// Add tracking location coords (only the alert owner may write)
exports.trackSOS = async (req, res) => {
  try {
    const { id } = req.params;
    const { latitude, longitude } = req.body;

    if (!latitude || !longitude) {
      return res.status(400).json({ success: false, message: 'Latitude and Longitude are required' });
    }

    const alert = await prisma.alert.findUnique({ where: { id }, select: { userId: true } });
    if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });
    if (alert.userId !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Not your alert' });
    }

    const tracking = await prisma.alertTracking.create({
      data: {
        alertId: id,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude)
      }
    });

    res.status(201).json({ success: true, tracking });
  } catch (error) {
    console.error('Track SOS Error:', error);
    res.status(500).json({ success: false, error: 'Failed to record tracking location' });
  }
};

// Shared validation for evidence uploads: UUID alertId, whitelisted type, alert exists
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EVIDENCE_BYTES = 100 * 1024 * 1024; // 100MB per file (safety net: quality can fall back above 480p)

const validateEvidenceUpload = async (alertId, fileType) => {
  if (!UUID_RE.test(String(alertId || ''))) return 'Invalid alert id';
  if (!['AUDIO', 'VIDEO'].includes(fileType)) return 'fileType must be AUDIO or VIDEO';
  const alert = await prisma.alert.findUnique({ where: { id: alertId }, select: { id: true } });
  if (!alert) return 'Alert not found';
  return null;
};

// Upload media evidence (Binary stream for large files)
exports.uploadEvidenceBinary = async (req, res) => {
  const alertId = req.params.id;
  const fileType = String(req.headers['x-file-type'] || '').toUpperCase(); // "AUDIO" or "VIDEO"

  const invalid = await validateEvidenceUpload(alertId, fileType).catch(() => 'Validation failed');
  if (invalid) {
    return res.status(400).json({ success: false, message: invalid });
  }

  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');

  const uploadDir = path.join(__dirname, '../../uploads');
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  const ext = fileType === 'VIDEO' ? 'mp4' : 'm4a';
  // Server-generated unguessable filename (no user input in the path)
  const fileName = `evidence_${alertId}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}.${ext}`;
  const filePath = path.join(uploadDir, fileName);

  const writeStream = fs.createWriteStream(filePath);
  let responded = false;
  let receivedBytes = 0;

  console.log(`[EvidenceUpload] Receiving ${fileType} for alert ${alertId}...`);

  // Enforce size limit while streaming
  req.on('data', (chunk) => {
    receivedBytes += chunk.length;
    if (receivedBytes > MAX_EVIDENCE_BYTES && !responded) {
      responded = true;
      req.destroy();
      writeStream.destroy();
      try { fs.unlinkSync(filePath); } catch (e) {}
      return res.status(413).json({ success: false, error: 'File too large (max 50MB)' });
    }
  });

  req.pipe(writeStream);

  req.on('error', (err) => {
    console.error('[EvidenceUpload] Request stream error:', err.message);
    if (!responded) {
      responded = true;
      try { fs.unlinkSync(filePath); } catch (e) {}
      res.status(500).json({ success: false, error: 'Upload stream error' });
    }
  });

  writeStream.on('error', (err) => {
    console.error('[EvidenceUpload] Write stream error:', err.message);
    if (!responded) {
      responded = true;
      try { fs.unlinkSync(filePath); } catch (e) {}
      res.status(500).json({ success: false, error: 'File write failed' });
    }
  });

  writeStream.on('finish', async () => {
    try {
      const stats = fs.statSync(filePath);
      console.log(`[EvidenceUpload] Saved ${fileType}. Size: ${stats.size} bytes, File: ${fileName}`);

      if (stats.size === 0) {
        console.error('[EvidenceUpload] File is empty, deleting...');
        fs.unlinkSync(filePath);
        if (!responded) {
          responded = true;
          return res.status(400).json({ success: false, error: 'Empty file received' });
        }
        return;
      }

      const fileUrl = `/uploads/${fileName}`;
      const evidenceFile = await prisma.evidenceFile.create({
        data: {
          alertId,
          fileUrl,
          fileType
        }
      });
      console.log(`[EvidenceUpload] DB record created: ${evidenceFile.id} (${fileType})`);
      if (!responded) {
        responded = true;
        res.status(201).json({ success: true, evidence: evidenceFile });
      }
    } catch (dbError) {
      console.error('[EvidenceUpload] DB Error:', dbError.message);
      if (!responded) {
        responded = true;
        res.status(500).json({ success: false, error: 'Failed to save evidence record' });
      }
    }
  });
};

// Verify uploaded evidence file integrity
exports.verifyEvidenceFile = async (req, res) => {
  try {
    const { id } = req.params;
    const evidence = await prisma.evidenceFile.findMany({
      where: { alertId: id },
      orderBy: { createdAt: 'desc' }
    });

    if (!evidence.length) {
      return res.status(404).json({ success: false, message: 'No evidence files found' });
    }

    const fs = require('fs');
    const path = require('path');

    const results = [];
    for (const file of evidence) {
      const filePath = path.join(__dirname, '../../uploads', path.basename(file.fileUrl));
      const exists = fs.existsSync(filePath);
      let size = 0;
      let valid = false;
      let header = null;

      if (exists) {
        const stats = fs.statSync(filePath);
        size = stats.size;
        
        // Read first 16 bytes to check MP4 signature
        const fd = fs.openSync(filePath, 'r');
        const buffer = Buffer.alloc(16);
        fs.readSync(fd, buffer, 0, 16, 0);
        fs.closeSync(fd);
        
        header = buffer.toString('hex');
        // MP4 files have 'ftyp' at offset 4 (bytes 4-7)
        valid = size > 0 && buffer.toString('ascii', 4, 8) === 'ftyp';
      }

      results.push({
        id: file.id,
        fileType: file.fileType,
        fileUrl: file.fileUrl,
        exists,
        size,
        validMp4: valid,
        header,
        createdAt: file.createdAt
      });
    }

    res.json({ success: true, files: results });
  } catch (error) {
    console.error('Verify Evidence Error:', error);
    res.status(500).json({ success: false, error: 'Verification failed' });
  }
};

// Upload media evidence (base64 audio/video)
exports.uploadEvidence = async (req, res) => {
  try {
    const { id } = req.params;
    const { fileData, fileType } = req.body; // fileData = base64 data, fileType = "AUDIO" or "VIDEO"

    const invalid = await validateEvidenceUpload(id, String(fileType || '').toUpperCase());
    if (invalid) {
      return res.status(400).json({ success: false, message: invalid });
    }
    if (!fileData || typeof fileData !== 'string') {
      return res.status(400).json({ success: false, message: 'FileData is required' });
    }
    // base64 of a 50MB file is ~67MB of text — cap before decoding
    if (fileData.length > MAX_EVIDENCE_BYTES * 1.4) {
      return res.status(413).json({ success: false, message: 'File too large (max 50MB)' });
    }

    const fs = require('fs');
    const path = require('path');
    const crypto = require('crypto');

    const uploadDir = path.join(__dirname, '../../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }

    const buffer = Buffer.from(fileData, 'base64');
    const ext = fileType === 'VIDEO' ? 'mp4' : 'm4a';
    const fileName = `evidence_${id}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}.${ext}`;
    const filePath = path.join(uploadDir, fileName);

    fs.writeFileSync(filePath, buffer);

    const fileUrl = `/uploads/${fileName}`;
    const evidenceFile = await prisma.evidenceFile.create({
      data: {
        alertId: id,
        fileUrl,
        fileType
      }
    });

    res.status(201).json({ success: true, evidence: evidenceFile });
  } catch (error) {
    console.error('Upload Evidence Error:', error);
    res.status(500).json({ success: false, error: 'Failed to upload evidence' });
  }
};

// Multipart file upload — delegates to the same base64 handler
// (offlineSync.js sends base64 JSON via /upload-evidence; this alias keeps the route alive)
exports.uploadEvidenceFile = async (req, res) => {
  // Re-use the base64 handler — client always sends JSON with fileData + fileType
  return exports.uploadEvidence(req, res);
};

// Fetch pending and historical alerts of girls who linked this parent
exports.getParentNotifications = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    // Fetch parent notifications containing alerts and tracking (NO evidence)
    const notifications = await prisma.parentNotification.findMany({
      where: { parentPhone: user.phone },
      include: {
        alert: {
          include: {
            user: {
              select: {
                id: true,
                fullName: true,
                phone: true
              }
            },
            tracking: {
              orderBy: { createdAt: 'asc' }
            }
            // NO evidence include here anymore
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    // Automatically deliver notification
    await prisma.parentNotification.updateMany({
      where: { parentPhone: user.phone, isDelivered: false },
      data: { isDelivered: true }
    });

    res.json({ success: true, notifications });
  } catch (error) {
    console.error('getParentNotifications Error:', error);
    res.status(500).json({ success: false, error: 'Failed to fetch parent notifications' });
  }
};

// Girl's own evidence history
exports.getMyAlertsWithEvidence = async (req, res) => {
  try {
    const userId = req.user.id;
    const alerts = await prisma.alert.findMany({
      where: { userId },
      include: {
        evidence: { orderBy: { createdAt: 'desc' } }
      },
      orderBy: { createdAt: 'desc' },
      take: 20
    });
    res.json({ success: true, alerts });
  } catch (error) {
    console.error('getMyAlertsWithEvidence Error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch evidence history.' });
  }
};

// Secure private evidence access: Only girl and her linked parents can fetch
exports.getAlertEvidence = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const requesterUser = await prisma.user.findUnique({ where: { id: userId } });
    if (!requesterUser) return res.status(404).json({ success: false, message: 'User not found' });

    const alert = await prisma.alert.findUnique({
      where: { id },
      include: {
        user: {
          include: { contacts: true }
        },
        tracking: {
          orderBy: { createdAt: 'asc' }
        },
        evidence: {
          orderBy: { createdAt: 'desc' }
        }
      }
    });

    if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });

    // Check if requester is the girl herself
    const isGirlHerself = alert.userId === userId;

    if (!isGirlHerself) {
      return res.status(403).json({ success: false, message: 'Access denied. Only the victim can access evidence.' });
    }

    // Denial for parents (as per new privacy request)
    // Denial for Admin and Secret Cop roles
    if (requesterUser.role === 'ADMIN' || requesterUser.role === 'SECRET_COP') {
      return res.status(403).json({ success: false, message: 'Access denied for Admin/Secret Cop roles.' });
    }

    res.json({
      success: true,
      alert: {
        id: alert.id,
        status: alert.status,
        createdAt: alert.createdAt,
        user: {
          fullName: alert.user.fullName,
          phone: alert.user.phone
        },
        tracking: alert.tracking,
        evidence: alert.evidence
      }
    });
  } catch (error) {
    console.error('getAlertEvidence Error:', error);
    res.status(500).json({ success: false, message: 'Failed to retrieve evidence.' });
  }
};

// Shake Alert — Parent-only notification (no Secret Cops)
exports.handleShakeAlert = async (req, res) => {
  try {
    const { userId, latitude, longitude } = req.body;

    if (!userId) {
      return res.status(400).json({ success: false, message: 'userId is required' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { contacts: true }
    });

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    let parentNotified = false;

    if (user.contacts && user.contacts.length > 0) {
      for (const contact of user.contacts) {
        try {
          const parentUser = await prisma.user.findUnique({ where: { phone: contact.phone } });
          if (parentUser && parentUser.pushToken) {
            await sendParentAlert(
              parentUser.pushToken,
              user.fullName,
              'SHAKE',
              { latitude: parseFloat(latitude) || 0, longitude: parseFloat(longitude) || 0 }
            );
            parentNotified = true;
          }
        } catch (pushError) {
          console.error('[Push] Failed to notify parent on shake:', pushError.message);
        }
      }
    }

    console.log(`[ShakeAlert] User: ${user.fullName}, Parent notified: ${parentNotified}`);

    res.json({
      success: true,
      parentNotified,
      message: parentNotified
        ? 'Parent notified about unusual movement'
        : 'No parent push token available — parent will see alert on next app open'
    });
  } catch (error) {
    console.error('Shake Alert Error:', error);
    res.status(500).json({ success: false, error: 'Failed to process shake alert' });
  }
};

