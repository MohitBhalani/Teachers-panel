require('dotenv').config();

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

const config = {
  port: process.env.PORT || 5000,
  mongoUri: process.env.MONGO_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',

  // Student app
  // The app session ends after this many days WITHOUT using the app (every day of use starts the count again)
  appInactivityDays: num(process.env.APP_INACTIVITY_DAYS, 7),
  // Subscription lock: false = every subject is free for now; true = a test needs an active subscription of that subject for that child
  enforceSubscription: String(process.env.ENFORCE_SUBSCRIPTION).toLowerCase() === 'true',
  // Payments: mode 'mock' (dev, real paisa nathi) | 'razorpay'
  payment: {
    mode: process.env.PAYMENT_MODE === 'razorpay' ? 'razorpay' : 'mock',
    keyId: process.env.RAZORPAY_KEY_ID || '',
    keySecret: process.env.RAZORPAY_KEY_SECRET || '',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
    mockSecret: 'mock_secret',
    orderReuseMinutes: 15,
  },
  // Image storage: 'cloudinary' (live) | 'local' (dev - backend/uploads ma save)
  storage: {
    mode: process.env.STORAGE_MODE === 'cloudinary' ? 'cloudinary' : 'local',
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || '',
    apiKey: process.env.CLOUDINARY_API_KEY || '',
    apiSecret: process.env.CLOUDINARY_API_SECRET || '',
    folder: process.env.CLOUDINARY_FOLDER || 'teachers-app',
    publicUrl: (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, ''),
    maxBytes: 5 * 1024 * 1024,
  },
  otp: {
    devMode: String(process.env.OTP_DEV_MODE).toLowerCase() === 'true',
    devCode: '123456',
    ttlSeconds: num(process.env.OTP_TTL_SECONDS, 300),
    resendSeconds: num(process.env.OTP_RESEND_SECONDS, 30),
    maxSendsPerHour: num(process.env.OTP_MAX_SENDS_PER_HOUR, 5),
    maxAttempts: num(process.env.OTP_MAX_ATTEMPTS, 5), // wrong OTP entries before the mobile number is blocked
    blockHours: num(process.env.OTP_BLOCK_HOURS, 24), // how long the block lasts
  },
};

// Production ma dev OTP (123456) kyarey allow nahi
if (process.env.NODE_ENV === 'production' && config.otp.devMode) {
  throw new Error('OTP_DEV_MODE must be false in production');
}

if (config.payment.mode === 'razorpay' && (!config.payment.keyId || !config.payment.keySecret)) {
  throw new Error('RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET required when PAYMENT_MODE=razorpay');
}
if (process.env.NODE_ENV === 'production' && config.payment.mode === 'mock') {
  throw new Error('PAYMENT_MODE must be razorpay in production');
}

if (config.storage.mode === 'cloudinary' && !(config.storage.cloudName && config.storage.apiKey && config.storage.apiSecret)) {
  throw new Error('CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET required when STORAGE_MODE=cloudinary');
}
if (process.env.NODE_ENV === 'production' && config.storage.mode === 'local') {
  throw new Error('STORAGE_MODE must be cloudinary in production');
}

module.exports = config;
