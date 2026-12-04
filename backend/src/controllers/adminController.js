const prisma = require('../lib/prisma');

// Function to calculate risk level based on case count
// 0-10: 1 (Green)
// 11-20: 2 (Orange)
// 21+: 3 (Red)
const calculateRiskLevel = (count) => {
  if (count <= 10) return 1;
  if (count <= 20) return 2;
  return 3;
};

exports.addRedZone = async (req, res) => {
  try {
    const { 
      name, latitude, longitude, 
      destLatitude, destLongitude, 
      pathData,
      riskLevel, caseCount, crimeType, 
      description, startTime, endTime, radius, isActive
    } = req.body;

    const redZone = await prisma.redZone.create({
      data: {
        name,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        destLatitude: destLatitude ? parseFloat(destLatitude) : null,
        destLongitude: destLongitude ? parseFloat(destLongitude) : null,
        pathData: pathData || null,
        riskLevel: calculateRiskLevel(parseInt(caseCount) || 0),
        caseCount: parseInt(caseCount) || 0,
        crimeType,
        description,
        startTime,
        endTime,
        radius: parseFloat(radius) || 500,
        isActive: isActive !== undefined ? Boolean(isActive) : true
      }
    });

    res.status(201).json({ success: true, redZone });
  } catch (error) {
    console.error('Add Red Zone Error:', error);
    res.status(500).json({ success: false, error: 'Failed to add red zone' });
  }
};

exports.getRedZones = async (req, res) => {
  try {
    const zones = await prisma.redZone.findMany({
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, zones });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to fetch zones' });
  }
};

exports.deleteRedZone = async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.redZone.delete({ where: { id } });
    res.json({ success: true, message: 'Deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Failed to delete' });
  }
};

exports.updateRedZone = async (req, res) => {
  try {
    const { id } = req.params;
    const { isActive, name, radius, startTime, endTime, caseCount, crimeType, description } = req.body;
    const updateData = {};
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);
    if (name !== undefined) updateData.name = name;
    if (radius !== undefined) updateData.radius = parseFloat(radius);
    if (startTime !== undefined) updateData.startTime = startTime;
    if (endTime !== undefined) updateData.endTime = endTime;
    if (caseCount !== undefined) {
      updateData.caseCount = parseInt(caseCount) || 0;
      updateData.riskLevel = calculateRiskLevel(updateData.caseCount);
    }
    if (crimeType !== undefined) updateData.crimeType = crimeType;
    if (description !== undefined) updateData.description = description;

    const redZone = await prisma.redZone.update({
      where: { id },
      data: updateData
    });
    res.json({ success: true, redZone });
  } catch (error) {
    console.error('Update Red Zone Error:', error);
    res.status(500).json({ success: false, error: 'Failed to update red zone' });
  }
};

// Analytics Data
// Get Analytics for Admin Dashboard
exports.getAnalytics = async (req, res) => {
  try {
    const totalUsers = await prisma.user.count();
    const redZonesCount = await prisma.redZone.count();
    const totalSOS = await prisma.alert.count();
    const activeSOS = await prisma.alert.count({ where: { status: 'ACTIVE' } });

    res.json({
      success: true,
      stats: {
        totalUsers,
        totalSOS,
        activeSOS,
        redZonesCount
      }
    });
  } catch (error) {
    console.error('Analytics Error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch analytics' });
  }
};

exports.getAdminSOSAlerts = async (req, res) => {
  try {
    const alerts = await prisma.alert.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            email: true,
            role: true
          }
        },
        evidence: true,
        responses: {
          include: {
            helper: {
              select: { id: true, fullName: true, phone: true }
            }
          }
        }
      }
    });

    res.json({ success: true, alerts });
  } catch (error) {
    console.error('Get Admin SOS Alerts Error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch SOS alerts for monitoring' });
  }
};

exports.resolveSOSByAdmin = async (req, res) => {
  try {
    const { alertId } = req.body;
    if (!alertId) {
      return res.status(400).json({ success: false, message: 'Alert ID required' });
    }

    const alert = await prisma.alert.update({
      where: { id: alertId },
      data: { status: 'RESOLVED', updatedAt: new Date() }
    });

    res.json({ success: true, message: 'SOS alert resolved successfully', alert });
  } catch (error) {
    console.error('Resolve SOS Admin Error:', error);
    res.status(500).json({ success: false, message: 'Failed to resolve SOS alert' });
  }
};

exports.getPendingSecretCops = async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      where: {
        role: 'BOY',
        isVerified: false,
        isSecretCopPending: true
      },
      // Never expose password hashes / push tokens to the client
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        profession: true,
        workAddress: true,
        address: true,
        isVerified: true,
        isSecretCopPending: true,
        createdAt: true
      }
    });
    res.json({ success: true, users });
  } catch (error) {
    console.error('CRITICAL ERROR [getPendingSecretCops]:', error);
    res.status(500).json({ success: false, message: 'Server Error: Check User table schema', error: error.message });
  }
};

exports.getVerifiedSecretCops = async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      where: {
        role: 'SECRET_COP',
        isVerified: true
      },
      select: {
        id: true,
        fullName: true,
        profession: true,
        phone: true,
        level: true,
        latitude: true,      // Registration Lat
        longitude: true,     // Registration Lng
        lastLocation: true,  // Live Lat/Lng
        address: true,
        suggestions: {       // Check their reports for location clues
          take: 1,
          orderBy: { createdAt: 'desc' },
          select: { latitude: true, longitude: true }
        }
      }
    });

    // 🎯 SMART TRACKER: Decide whether to show Home or Live location
    const formattedUsers = users.map(u => {
      const isLive = u.lastLocation && (new Date() - new Date(u.lastLocation.updatedAt) < 600000);
      
      // Use EXACT coordinates from database (from the new GPS button)
      let finalLat = isLive ? u.lastLocation.latitude : (u.latitude || u.lastLocation?.latitude);
      let finalLng = isLive ? u.lastLocation.longitude : (u.longitude || u.lastLocation?.longitude);

      return {
        id: u.id,
        // ANONYMIZE for Privacy: Hide real name on the map
        fullName: `Secret Cop #${u.id.slice(-4)}`, 
        latitude: finalLat,
        longitude: finalLng,
        status: isLive ? 'LIVE' : 'OFFLINE',
        profession: u.profession
      };
    }).filter(u => u.latitude && u.longitude);

    res.json({ success: true, users: formattedUsers });
  } catch (error) {
    console.error('CRITICAL ERROR [getVerifiedSecretCops]:', error);
    res.status(500).json({ success: false, message: 'Server Error', error: error.message });
  }
};

exports.verifySecretCop = async (req, res) => {
  try {
    const { userId, action } = req.body;
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        role: action === 'approve' ? 'SECRET_COP' : 'BOY',
        isVerified: action === 'approve',
        isSecretCopPending: false // Clear pending status regardless of decision
      }
    });
    res.json({ success: true, message: `User ${action === 'approve' ? 'verified as Secret Cop' : 'rejected'}` });
  } catch (error) {
    console.error('CRITICAL ERROR [verifySecretCop]:', error);
    res.status(500).json({ success: false, message: 'Server Error: Verify User failed', error: error.message });
  }
};

exports.getIntelRequests = async (req, res) => {
  try {
    const requests = await prisma.hazardSuggestion.findMany({
      where: { status: 'PENDING' },
      include: {
        user: {
          select: {
            fullName: true,
            phone: true,
            address: true,
            level: true,
            awards: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json({ success: true, requests });
  } catch (error) {
    console.error('CRITICAL ERROR [getIntelRequests]:', error);
    res.status(500).json({ success: false, message: 'Server Error: Check HazardSuggestion schema', error: error.message });
  }
};

exports.verifyIntel = async (req, res) => {
  try {
    const { reportId, action } = req.body;

    const report = await prisma.hazardSuggestion.findUnique({
      where: { id: reportId },
      include: { user: true }
    });

    if (!report) return res.status(404).json({ success: false, message: 'Report not found' });

    if (action === 'approve') {
      // 1. Mark report as APPROVED
      await prisma.hazardSuggestion.update({
        where: { id: reportId },
        data: { status: 'APPROVED' }
      });

      // 2. Create a live RedZone with correctly calculated risk level
      await prisma.redZone.create({
        data: {
          name: report.name,
          latitude: report.latitude,
          longitude: report.longitude,
          destLatitude: report.destLatitude,
          destLongitude: report.destLongitude,
          pathData: report.pathData,
          startTime: report.startTime,
          endTime: report.endTime,
          type: report.type,
          description: report.description,
          riskLevel: calculateRiskLevel(report.caseCount || 0),
          caseCount: report.caseCount || 0,
          isVerified: true
        }
      });

      // 3. User Level UP + Award UP
      await prisma.user.update({
        where: { id: report.userId },
        data: {
          level: { increment: 1 },
          awards: { increment: 1 }
        }
      });

    } else if (action === 'reject') {
      // 1. Mark as REJECTED
      await prisma.hazardSuggestion.update({
        where: { id: reportId },
        data: { status: 'REJECTED' }
      });

      // 2. User Level DOWN (Min level 1)
      if (report.user && report.user.level > 1) {
        await prisma.user.update({
          where: { id: report.userId },
          data: { level: { decrement: 1 } }
        });
      }
    }

    res.json({ success: true, message: `Report ${action}d successfully` });
  } catch (error) {
    console.error('Verify Intel Error:', error);
    res.status(500).json({ success: false, message: 'Failed to process verification' });
  }
};

exports.getLeaderboard = async (req, res) => {
  try {
    const leaderboard = await prisma.user.findMany({
      where: {
        role: 'SECRET_COP',
        isVerified: true
      },
      select: {
        id: true,
        fullName: true,
        level: true,
        points: true
      },
      orderBy: [
        { level: 'desc' },
        { points: 'desc' }
      ]
    });

    res.json({ success: true, leaderboard });
  } catch (error) {
    console.error('CRITICAL ERROR [getLeaderboard]:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch leaderboard' });
  }
};
