const path = require("path");
var uuid = require("uuid").v4;
const nodemailer = require("nodemailer");
const ENV = process.env
const admin = require("firebase-admin");

const twilio = require("twilio");
const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const clientNumber = "+14155238886";
const WhatsappclientNumber = "+14155238886";
const fs = require('fs');
const client = twilio(accountSid, authToken);
let TWILIO_API_KEY = process.env.TWILIO_API_KEY;
let TWILIO_API_SECRET = process.env.TWILIO_API_SECRET;
let TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID;
// Removed ffmpeg
module.exports = {
  sendPushNotification: async (notificationData) => {
    try {
      const {
        token,
        title,
        body,
        type,
        sender_id,
        sender_name,
        sender_image,
        request_id,
        image
      } = notificationData;

      const message = {
        token: token,
        // ✅ REQUIRED for popup when app is killed
        notification: {
          title: title || "ParkEZ",
          body: String(body),
        },

        // ✅ ANDROID CONFIG (HEADS-UP NOTIFICATION)
        android: {
          priority: "high",
          notification: {
            channelId: "high_importance_channel", // MUST match Flutter
            sound: "default",
            visibility: "PUBLIC",
            priority: "high",
            defaultSound: true,
            defaultVibrateTimings: true,
          },
        },

        // ✅ DATA PAYLOAD (for click handling)
        data: {
          title: title || "ParkEZ",
          body: String(body),
          message: String(body),
          type: String(type || ''),
          sender_id: String(sender_id || '0'),
          sender_name: sender_name || '',
          sender_image: sender_image || '',
          request_id: request_id ? String(request_id) : '',
        },

        // ✅ iOS CONFIG
        apns: {
          payload: {
            aps: {
              sound: "default",
              contentAvailable: true,
            },
          },
          headers: {
            "apns-push-type": "alert",
            "apns-priority": "10",
            "apns-topic": "com.parkez.app"
          },
        },
      };

      console.log("Push Payload:", message);

      const response = await admin.messaging().send(message);

      console.log("✅ Push sent:", response);

      return true;

    } catch (err) {
      console.error("❌ Push Error:", err);
      return false;
    }
  },


  isValidNonExpiredDate: (dateStr) => {
    if (!dateStr || typeof dateStr !== 'string') return { valid: false, error: 'Date string (YYYY-MM-DD) is required' };
    const clean = dateStr.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
      return { valid: false, error: 'Date must be in YYYY-MM-DD format' };
    }
    const [y, m, d] = clean.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      return { valid: false, error: 'Invalid calendar date' };
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    if (clean < todayStr) {
      return { valid: false, error: 'Document is expired. Expiry date must be today or in the future' };
    }
    return { valid: true, date: clean };
  },
  isValidDocumentUrl: (val, kind = 'image') => {
    if (!val || typeof val !== 'string') return false;
    const raw = val.trim();
    if (!raw) return false;
    const isPath = raw.startsWith('/images/') || /^https?:\/\//i.test(raw);
    if (!isPath) return false;
    const cleanPath = raw.split('?')[0].toLowerCase();
    const allowedExts =
      kind === 'permit'
        ? ['.pdf', '.jpg', '.jpeg', '.png', '.webp']
        : ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
    return allowedExts.some((ext) => cleanPath.endsWith(ext));
  },
  validateUploadedFile: (file, options = {}) => {
    const kind = options.kind || 'image';
    const maxBytes = options.maxBytes || 10 * 1024 * 1024;
    if (!file || typeof file !== 'object') {
      return { valid: false, error: 'Uploaded file is required' };
    }
    const size = Number(file.size || (file.data ? file.data.length : 0));
    if (!size || size <= 0) {
      return { valid: false, error: 'Uploaded file cannot be empty' };
    }
    if (size > maxBytes) {
      return { valid: false, error: `File exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))}MB` };
    }

    const name = String(file.name || '').toLowerCase();
    const ext = path.extname(name);
    const mime = String(file.mimetype || '').toLowerCase();

    const imageExts = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
    const imageMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
    const permitExts = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];
    const permitMimes = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

    const allowedExts = kind === 'permit' ? permitExts : imageExts;
    const allowedMimes = kind === 'permit' ? permitMimes : imageMimes;

    if (!allowedExts.includes(ext)) {
      return { valid: false, error: `Invalid file extension "${ext || 'unknown'}". Allowed: ${allowedExts.join(', ')}` };
    }
    if (mime && mime !== 'application/octet-stream' && !allowedMimes.includes(mime)) {
      return { valid: false, error: `Invalid file MIME type "${mime}". Allowed: ${allowedMimes.join(', ')}` };
    }

    // Magic-byte signature check when buffer is in memory
    if (Buffer.isBuffer(file.data) && file.data.length >= 4) {
      const b = file.data;
      const isJpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
      const isPng = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
      const isWebp = b.length >= 12 && b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP';
      const isHeic = b.length >= 12 && b.slice(4, 8).toString('ascii') === 'ftyp';
      const isPdf = b.slice(0, 4).toString('ascii') === '%PDF';

      const signatureOk =
        kind === 'permit'
          ? (ext === '.pdf' ? isPdf : isJpeg || isPng || isWebp)
          : isJpeg || isPng || isWebp || isHeic;

      if (!signatureOk) {
        return { valid: false, error: `File contents do not match a valid ${kind === 'permit' ? 'PDF or image' : 'image'} format` };
      }
    }

    return { valid: true };
  },
  toImageUrl: (req, val) => {
    if (!val) return null;
    const raw = String(val).trim();
    if (!raw) return null;
    if (/^https?:\/\//i.test(raw)) return raw;
    // Leave bare icon names (e.g. "Wifi", "Home") untouched for frontend icon components
    const looksLikeFile = raw.includes('/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(raw);
    if (!looksLikeFile) return raw;
    const clean = raw.replace(/^\/+/, '');
    const withPrefix = clean.startsWith('images/') ? clean : `images/${clean}`;
    const host = req && req.get ? `${req.protocol}://${req.get('host')}` : (process.env.BASE_URL || '').replace(/\/+$/, '');
    return host ? `${host}/${withPrefix}` : `/${withPrefix}`;
  },
  fileUpload: (file, folder) => {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error("No file provided"));
      
      const extension = path.extname(file.name);
      const filename = uuid() + extension;
      const destDir = path.join(__dirname, `../public/images/${folder}`);
      if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
      }
      const destPath = path.join(destDir, filename);
      
      file.mv(destPath, (err) => {
        if (err) return reject(err);
        resolve(`/images/${folder}/${filename}`);
      });
    });
  },
  success: function (res, message, body = {}, code = 200) {
    return res.status(code).json({
      success: true,
      code: code,
      message: message,
      body: body,
    });
  },

  // ❌ FAILED (validation errors, bad request, etc.)
  failed: function (res, message = "Request failed", body = {}, code = 400) {
    return res.status(code).json({
      success: false,
      code: code,
      message: message,
      body: body,
    });
  },

  // 🔐 UNAUTHORIZED
  unauthorized: function (res, message = "Unauthorized access", body = {}, code = 401) {
    return res.status(code).json({
      success: false,
      code: code,
      message: message,
      body: body,
    });
  },

  // 🚫 FORBIDDEN
  forbidden: function (res, message = "Forbidden", body = {}, code = 403) {
    return res.status(code).json({
      success: false,
      code: code,
      message: message,
      body: body,
    });
  },

  // 💥 SERVER ERROR
  error: function (res, message = "Internal server error", body = {}, code = 500) {
    return res.status(code).json({
      success: false,
      code: code,
      message: message,
      body: body,
    });
  },
  checkValidation: async (v) => {
    var errorsResponse;

    await v.check().then(function (matched) {
      if (!matched) {
        var valdErrors = v.errors;
        var respErrors = [];
        Object.keys(valdErrors).forEach(function (key) {
          if (valdErrors && valdErrors[key] && valdErrors[key].message) {
            respErrors.push(valdErrors[key].message);
          }
        });
        errorsResponse = respErrors.join(", ");
      }
    });
    return errorsResponse;
  },
  unixTimestamp: function () {
    var time = Date.now();
    var n = time / 1000;
    return (time = Math.floor(n));
  },
  sendEmail: async (to, subject, html) => {
    try {

      const transport = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 587,
        secure: false,
        auth: {
          user: process.env.SMTP_USER.trim(),
          pass: process.env.SMTP_PASSWORD.trim(),
        },
      });

      const mailOptions = {
        from: "ajay.cqlsysinfo@gmail.com",
        to,
        subject,
        html,
      };

      await transport.sendMail(mailOptions);
    } catch (err) {
      console.error("Email sending failed:", err);
      throw err;
    }
  },
  twillow_code: async (phoneNumber, otp) => {
    try {
      const cleanPhone = phoneNumber.replace(/\s+/g, "");

      const message = await client.messages.create({
        from: "whatsapp:+14155238886",
        to: `whatsapp:${cleanPhone}`,
        body: `Your OTP is ${otp}`,
      });

      console.log("WhatsApp SID:", message.sid);
      return true;

    } catch (error) {
      console.error("Twilio WhatsApp Error:", error);
      throw error;
    }
  },
  deleteFileIfExists: (filePath) => {
    try {
      console.log('filepath', filePath)
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch (err) {
      console.log("File delete error:", err);
      throw err
    }
  },








}
