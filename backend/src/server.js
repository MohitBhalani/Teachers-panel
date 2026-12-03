const app = require('./app');
const connectDB = require('./config/db');
const { port } = require('./config');
const { expireDue } = require('./modules/subscription/subscription.service');
const { bootstrap } = require('./bootstrap');

(async () => {
  try {
    await connectDB();
    await bootstrap(); // default data, upgrades, indexes
    app.listen(port, () => console.log(`Server running on http://localhost:${port}`));

    // Expire thayela subscriptions ne EXPIRED mark karo (startup + dar kalake). Status endsAt thi pan derive thay che.
    const sweep = () => expireDue().catch((e) => console.error('expireDue failed:', e.message));
    sweep();
    setInterval(sweep, 60 * 60 * 1000).unref();
  } catch (err) {
    console.error('Startup failed:', err.message);
    process.exit(1);
  }
})();
