const axios = require('axios');

/**
 * Send Emergency SMS via Fast2SMS API to guardian phone numbers.
 * @param {Array<string>} phoneNumbers - List of target phone numbers
 * @param {string} victimName - Name of person triggering emergency
 * @param {number} latitude - Emergency GPS latitude
 * @param {number} longitude - Emergency GPS longitude
 */
async function sendEmergencySms(phoneNumbers, victimName, latitude, longitude) {
  const apiKey = process.env.FAST2SMS_API_KEY;
  if (!apiKey) {
    console.log('[Fast2SMS] FAST2SMS_API_KEY not set in .env — skipping Fast2SMS API dispatch.');
    return { success: false, message: 'API key missing' };
  }

  if (!phoneNumbers || phoneNumbers.length === 0) {
    return { success: false, message: 'No target phone numbers provided' };
  }

  // Sanitize and format phone numbers (remove +91, spaces, country codes)
  const formattedNumbers = phoneNumbers
    .map(num => String(num).replace(/[^0-9]/g, ''))
    .map(num => num.length > 10 ? num.slice(-10) : num)
    .filter(num => num.length === 10)
    .join(',');

  if (!formattedNumbers) {
    return { success: false, message: 'No valid 10-digit phone numbers' };
  }

  const mapUrl = `https://maps.google.com/?q=${latitude},${longitude}`;
  const messageText = `🚨 EMERGENCY SOS! Chetna safety alert from ${victimName || 'Someone'}. Live Location: ${mapUrl}. Tap link immediately!`;

  try {
    const response = await axios.post(
      'https://www.fast2sms.com/dev/bulkV2',
      {
        route: 'q',
        message: messageText,
        language: 'english',
        flash: 0,
        numbers: formattedNumbers,
      },
      {
        headers: {
          authorization: apiKey,
          'Content-Type': 'application/json',
        },
      }
    );

    console.log(`[Fast2SMS] Emergency SMS sent to (${formattedNumbers}):`, response.data);
    return { success: true, data: response.data };
  } catch (error) {
    console.error('[Fast2SMS] SMS dispatch error:', error.response?.data || error.message);
    return { success: false, error: error.message };
  }
}

module.exports = { sendEmergencySms };
