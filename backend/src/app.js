const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const { clientUrl } = require('./config');
const { notFound, errorHandler } = require('./middlewares/error');
const storage = require('./modules/uploads/storage.service');

const app = express();

app.use(helmet());
app.use(cors({ origin: clientUrl, credentials: true }));
// rawBody: Razorpay webhook signature verify mate joiye
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(morgan('dev'));

// Local (dev) image storage serve karva. Cloudinary mode ma aa jaruri nathi.
if (storage.providerName === 'local') {
  app.use('/uploads', express.static(storage.UPLOAD_DIR, {
    index: false,
    dotfiles: 'deny',
    setHeaders: (res) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); // panel (alag origin) ma dekhay te mate
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
}

app.get('/api/health', (req, res) => res.json({ success: true, message: 'API is running' }));

// Panel routes
app.use('/api/panel/auth', require('./modules/auth/auth.routes'));
app.use('/api/panel/teachers', require('./modules/teachers/teachers.routes'));
app.use('/api/panel', require('./modules/permissions/roles.routes')); // /permissions, /roles
app.use('/api/panel/selection', require('./modules/selection/selection.routes'));
app.use('/api/panel/questions', require('./modules/questions/questions.routes'));
app.use('/api/panel/dashboard', require('./modules/dashboard/dashboard.routes'));
app.use('/api/panel/uploads', require('./modules/uploads/uploads.routes'));

// Student app APIs
app.use('/api/app/auth', require('./modules/app-auth/auth.routes'));
app.use('/api/app', require('./modules/app-profile/profile.routes'));
app.use('/api/app', require('./modules/app-content/content.routes'));
app.use('/api/app', require('./modules/app-tests/tests.routes'));
app.use('/api/app', require('./modules/subscription/subscription.routes'));

// Subscription plans (panel) + Razorpay webhook
app.use('/api/panel/plans', require('./modules/subscription/plans.routes'));
app.use('/api/panel', require('./modules/payments/payments.routes')); // /orders, /transactions, /payments/summary
app.post('/api/webhooks/razorpay', require('./modules/subscription/subscription.controller').webhook);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
