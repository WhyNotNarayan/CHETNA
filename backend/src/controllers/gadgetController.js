const prisma = require('../lib/prisma');

/**
 * Register or Pair a physical ESP32 Gadget to a User (e.g. Preeti).
 * Preserves original owner unless explicitly reassigned.
 */
exports.pairGadget = async (req, res) => {
  try {
    const { gadgetId, ownerId } = req.body;
    const userId = ownerId || req.user?.id;

    if (!gadgetId || !userId) {
      return res.status(400).json({ success: false, message: 'Gadget ID and User ID required' });
    }

    const gadget = await prisma.gadgetDevice.upsert({
      where: { gadgetId },
      update: {
        lastConnected: new Date(),
        updatedAt: new Date()
      },
      create: {
        gadgetId,
        ownerId: userId
      },
      include: {
        owner: {
          select: { id: true, fullName: true, phone: true }
        }
      }
    });

    res.json({
      success: true,
      message: 'Gadget paired successfully',
      gadget
    });
  } catch (error) {
    console.error('[Gadget] Pair error:', error);
    res.status(500).json({ success: false, message: 'Failed to pair gadget' });
  }
};

/**
 * Get Gadget Details & Owner Information.
 */
exports.getGadgetInfo = async (req, res) => {
  try {
    const { gadgetId } = req.params;
    const gadget = await prisma.gadgetDevice.findUnique({
      where: { gadgetId },
      include: {
        owner: {
          select: { id: true, fullName: true, phone: true }
        }
      }
    });

    if (!gadget) {
      return res.status(404).json({ success: false, message: 'Gadget not found' });
    }

    res.json({ success: true, gadget });
  } catch (error) {
    console.error('[Gadget] Info error:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch gadget info' });
  }
};
