const Sequelize = require('sequelize');
module.exports = function (sequelize, DataTypes) {
  return sequelize.define('users', {
    id: {
      autoIncrement: true,
      type: DataTypes.BIGINT.UNSIGNED,
      allowNull: false,
      primaryKey: true
    },
    role: {
      type: DataTypes.ENUM('Admin', 'User', 'Host'),
      allowNull: false,
      defaultValue: "User"
    },
    countryCode: {
      type: DataTypes.STRING(10),
      allowNull: true
    },
    password: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    phone: {
      type: DataTypes.STRING(30),
      allowNull: true
    },
    email: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    socialId: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    socialType: {
      type: DataTypes.ENUM('Google', 'Apple', 'UAEPass', 'Email'),
      allowNull: true
    },
    otp: {
      type: DataTypes.STRING(10),
      allowNull: true
    },
    otpVerify: {
      type: DataTypes.ENUM('no_verify', 'verify'),
      allowNull: false,
      defaultValue: "no_verify"
    },
    name: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    gender: {
      type: DataTypes.ENUM('Male', 'Female'),
      allowNull: true
    },
    dob: {
      type: DataTypes.DATEONLY,
      allowNull: true
    },
    isNotification: {
      type: DataTypes.ENUM('On', 'Off'),
      allowNull: false,
      defaultValue: "On"
    },
    isLocation: {
      type: DataTypes.ENUM('On', 'Off'),
      allowNull: false,
      defaultValue: "On"
    },
    location: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    latitude: {
      type: DataTypes.DECIMAL(10, 8),
      allowNull: true
    },
    longitude: {
      type: DataTypes.DECIMAL(11, 8),
      allowNull: true
    },
    status: {
      type: DataTypes.ENUM('Active', 'Inactive', 'Suspended', 'Pending'),
      allowNull: false,
      defaultValue: "Active"
    },
    socketId: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    deviceToken: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    deviceType: {
      type: DataTypes.ENUM('Android', 'iOS', 'Web'),
      allowNull: true
    },
    loginTime: {
      type: DataTypes.INTEGER,
      allowNull: true
    },

    forgotHash: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    image: { type: DataTypes.STRING(500), allowNull: true },
    otpExpiresAt: { type: DataTypes.DATE, allowNull: true },
    otpAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    onboardingStep: {
      type: DataTypes.ENUM('pending', 'profile', 'permissions', 'accountType', 'done'),
      allowNull: false, defaultValue: 'pending'
    },
    idDocumentType: {
      type: DataTypes.ENUM('Emirates ID', 'Passport', 'UAE Pass'),
      allowNull: true
    },
    idDocumentNumber: {
      type: DataTypes.STRING(100),
      allowNull: true
    },
    idDocumentExpiry: {
      type: DataTypes.DATEONLY,
      allowNull: true
    },
    idDocumentFront: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    idDocumentBack: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    selfieImage: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    verificationStatus: {
      type: DataTypes.ENUM('Unverified', 'Pending', 'Verified', 'Rejected'),
      allowNull: false,
      defaultValue: 'Unverified'
    },
    verificationNotes: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    verifiedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    holidayHomePermitDoc: {
      type: DataTypes.STRING(500),
      allowNull: true
    },
    holidayHomePermitNumber: {
      type: DataTypes.STRING(100),
      allowNull: true
    },
    holidayHomePermitStatus: {
      type: DataTypes.ENUM('Not_Uploaded', 'Pending', 'Approved', 'Rejected'),
      allowNull: false,
      defaultValue: 'Not_Uploaded'
    },
    holidayHomePermitExpiry: {
      type: DataTypes.DATEONLY,
      allowNull: true
    },
    accountHolderName: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    bankName: {
      type: DataTypes.STRING(255),
      allowNull: true
    },
    iban: {
      type: DataTypes.STRING(50),
      allowNull: true
    },
    trn: {
      type: DataTypes.STRING(50),
      allowNull: true
    },
    payoutStatus: {
      type: DataTypes.ENUM('Not_Added', 'Pending', 'Verified', 'Rejected'),
      allowNull: false,
      defaultValue: 'Not_Added'
    },
    admin_commission: {
      type: DataTypes.DECIMAL(5, 2),
      allowNull: true,
      defaultValue: 15.00
    },
    adminCommission: {
      type: DataTypes.VIRTUAL,
      get() {
        return this.getDataValue('admin_commission');
      },
      set(val) {
        this.setDataValue('admin_commission', val);
      }
    },
  }, {
    sequelize,
    tableName: 'users',
    timestamps: true,
    paranoid: true,
    indexes: [
      {
        name: "PRIMARY",
        unique: true,
        using: "BTREE",
        fields: [
          { name: "id" },
        ]
      },
      {
        name: "idx_users_role",
        using: "BTREE",
        fields: [
          { name: "role" },
        ]
      },
      {
        name: "idx_users_phone",
        using: "BTREE",
        fields: [
          { name: "phone" },
        ]
      },
      {
        name: "idx_users_socialId",
        using: "BTREE",
        fields: [
          { name: "socialId" },
        ]
      },
      {
        name: "idx_users_status",
        using: "BTREE",
        fields: [
          { name: "status" },
        ]
      },
      {
        name: "idx_users_deletedAt",
        using: "BTREE",
        fields: [
          { name: "deletedAt" },
        ]
      },
    ]
  });
};
