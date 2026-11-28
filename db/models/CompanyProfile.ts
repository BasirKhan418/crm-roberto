import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";
const CompanyProfileSchema = new mongoose.Schema({
    // M01: the company this record belongs to (owner field below stays "created by").
    // Not required during the transition; M10 makes it required after production verification.
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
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
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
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
      required: [true, 'VAT number is required'],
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