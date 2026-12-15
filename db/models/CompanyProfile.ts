import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";
const CompanyProfileSchema = new mongoose.Schema({
    // M01: the company this record belongs to (owner field below stays "created by").
    // Required since M10/B2 (scripts/migrations/20261206-finalize-company-scope.ts verifies no record lacks it).
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true, // M10/B2: closes the M01 transition (every legacy record carries its company)
      default: null,
      index: true,
    },
    user:{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
    },
    companyName: { type: String, required: true,trim: true, },
    
      ownerName: {
      type: String,
      required: [true, 'Owner name is required'],
      trim: true,
    },
    // Phone and VAT number may still be empty on a profile created with the workspace (ensureCompanyProfile); the
    // profile form requires both (validators/cprofile.schema.ts).
    phone: {
      type: String,
      default: '',
      trim: true,
    },

    businessEmail: {
      type: String,
      required: [true, 'Business email is required'],
      lowercase: true,
      trim: true,
    },
 
    streetNumber: {
      type: String,
      trim: true,
      default: null,
    },
    streetName: {
      type: String,
      trim: true,
      default: null,
    },
    postalCode: {
      type: String,
      trim: true,
      default: null,
    },
    city: {
      type: String,
      trim: true,
      default: null,
    },
    country: {
      type: String,
      trim: true,
      default: null,
    },
    address: {
      type: String,
      trim: true,
      default: null,
    },
    vatNumber: {
      type: String,
      default: '',
      trim: true,
    },
    rcsNumber: {
      type: String,
      trim: true,
      default: null,
    },
    businessAuthorizationNumber: {
      type: String,
      trim: true,
      default: null,
    },
    matriculeNumber: {
      type: String,
      trim: true,
      default: null,
    },
    iban: {
      type: String,
      trim: true,
      default: null,
    },
    bankName: {
      type: String,
      trim: true,
      default: null,
    },
    legalIdentifier: {
      type: String,
      trim: true,
      default: null,
    },
    // Test report v3 I17: insurance and qualifications, printed on quotes and invoices when set.
    decennaleInsurer: { type: String, trim: true, default: null },
    decennalePolicyNumber: { type: String, trim: true, default: null },
    decennaleValidUntil: { type: String, trim: true, default: null }, // "YYYY-MM-DD"
    rcInsurer: { type: String, trim: true, default: null },
    rcPolicyNumber: { type: String, trim: true, default: null },
    rcValidUntil: { type: String, trim: true, default: null }, // "YYYY-MM-DD"
    qualifications: { type: String, trim: true, default: null, maxlength: 500 },
    logoUrl: {
      type: String,
      default: null,
    },
    logoKey: {
      type: String,
      default: null,
    },
}, { timestamps: true })
CompanyProfileSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

export default mongoose.models.CompanyProfile || mongoose.model('CompanyProfile', CompanyProfileSchema);