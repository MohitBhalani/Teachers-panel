const mongoose = require('mongoose');

const { ObjectId, Mixed } = mongoose.Schema.Types;

// Razorpay payment record (success + failed). Panel ma "Transactions" (M9) aa collection mathi dekhase.
const transactionSchema = new mongoose.Schema(
  {
    order: { type: ObjectId, ref: 'Order', required: true, index: true },
    user: { type: ObjectId, ref: 'AppUser', required: true, index: true },
    gateway: { type: String, enum: ['razorpay', 'mock'], required: true },
    gatewayOrderId: { type: String },
    gatewayPaymentId: { type: String, required: true, unique: true },

    amountPaise: { type: Number, required: true },
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: ['CAPTURED', 'FAILED'], required: true },
    source: { type: String, enum: ['VERIFY', 'WEBHOOK'], required: true },

    // Razorpay user data
    method: { type: String },
    email: { type: String },
    contact: { type: String },
    errorCode: { type: String },
    errorDescription: { type: String },
    raw: { type: Mixed },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Transaction', transactionSchema);
