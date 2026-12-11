/**
 * Idempotent startup schema sync for columns and tables added after initial deployment.
 * Ensures live databases have all required tables/columns before handling API requests.
 */
async function ensureColumns(qi, tableName, columnSpecs) {
  const existing = await qi.describeTable(tableName);
  for (const [colName, colDef] of columnSpecs) {
    if (!existing[colName]) {
      await qi.addColumn(tableName, colName, colDef);
      console.log(`[ensureSchema] Added column ${tableName}.${colName}`);
    }
  }
}

async function ensureSchema(db) {
  try {
    const qi = db.sequelize.getQueryInterface();
    const { DataTypes } = db.Sequelize;

    // 1. Create any new tables if missing
    const newModels = [
      db.propertyCalendar,
      db.bookingChangeRequests,
      db.wishlistFolders,
      db.blockedUsers,
      db.clearedChats,
    ].filter(Boolean);

    for (const model of newModels) {
      await model.sync();
    }

    // 2. Ensure columns on existing tables
    await ensureColumns(qi, db.users.getTableName(), [
      ['idDocumentType', { type: DataTypes.ENUM('Emirates ID', 'Passport', 'UAE Pass'), allowNull: true }],
      ['idDocumentNumber', { type: DataTypes.STRING(100), allowNull: true }],
      ['idDocumentExpiry', { type: DataTypes.DATEONLY, allowNull: true }],
      ['idDocumentFront', { type: DataTypes.STRING(500), allowNull: true }],
      ['idDocumentBack', { type: DataTypes.STRING(500), allowNull: true }],
      ['selfieImage', { type: DataTypes.STRING(500), allowNull: true }],
      ['verificationStatus', { type: DataTypes.ENUM('Unverified', 'Pending', 'Verified', 'Rejected'), allowNull: false, defaultValue: 'Unverified' }],
      ['verificationNotes', { type: DataTypes.TEXT, allowNull: true }],
      ['verifiedAt', { type: DataTypes.DATE, allowNull: true }],
      ['holidayHomePermitDoc', { type: DataTypes.STRING(500), allowNull: true }],
      ['holidayHomePermitNumber', { type: DataTypes.STRING(100), allowNull: true }],
      ['holidayHomePermitStatus', { type: DataTypes.ENUM('Not_Uploaded', 'Pending', 'Approved', 'Rejected'), allowNull: false, defaultValue: 'Not_Uploaded' }],
      ['holidayHomePermitExpiry', { type: DataTypes.DATEONLY, allowNull: true }],
      ['accountHolderName', { type: DataTypes.STRING(255), allowNull: true }],
      ['bankName', { type: DataTypes.STRING(255), allowNull: true }],
      ['iban', { type: DataTypes.STRING(50), allowNull: true }],
      ['trn', { type: DataTypes.STRING(50), allowNull: true }],
      ['payoutStatus', { type: DataTypes.ENUM('Not_Added', 'Pending', 'Verified', 'Rejected'), allowNull: false, defaultValue: 'Not_Added' }],
      ['admin_commission', { type: DataTypes.DECIMAL(5, 2), allowNull: true, defaultValue: 15.0 }],
    ]);

    await ensureColumns(qi, db.properties.getTableName(), [
      ['reviewStatus', { type: DataTypes.ENUM('Draft', 'In_Review', 'Approved', 'Rejected'), allowNull: false, defaultValue: 'In_Review' }],
      ['rejectionReason', { type: DataTypes.TEXT, allowNull: true }],
      ['houseRules', { type: DataTypes.TEXT, allowNull: true }],
      ['bookingSettings', { type: DataTypes.TEXT, allowNull: true }],
      ['checkInInstructions', { type: DataTypes.TEXT, allowNull: true }],
    ]);

    await ensureColumns(qi, db.bookings.getTableName(), [
      ['bookingNumber', { type: DataTypes.STRING(40), allowNull: true }],
      ['cancellationReason', { type: DataTypes.TEXT, allowNull: true }],
      ['cancelledAt', { type: DataTypes.DATE, allowNull: true }],
    ]);

    await ensureColumns(qi, db.reviews.getTableName(), [
      ['bookingId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['reviewType', { type: DataTypes.ENUM('guest_to_property', 'host_to_guest'), allowNull: false, defaultValue: 'guest_to_property' }],
      ['photos', { type: DataTypes.TEXT, allowNull: true }],
      ['hostReply', { type: DataTypes.TEXT, allowNull: true }],
      ['hostRepliedAt', { type: DataTypes.DATE, allowNull: true }],
    ]);

    await ensureColumns(qi, db.wishlists.getTableName(), [
      ['folderId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
    ]);

    await ensureColumns(qi, db.reportUser.getTableName(), [
      ['propertyId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['roomId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['messageId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
    ]);

    await ensureColumns(qi, db.chatRoom.getTableName(), [
      ['propertyId', { type: DataTypes.BIGINT.UNSIGNED, allowNull: true }],
      ['roomType', { type: DataTypes.ENUM('direct', 'support'), allowNull: false, defaultValue: 'direct' }],
    ]);

    await ensureColumns(qi, db.messages.getTableName(), [
      ['mediaUrl', { type: DataTypes.STRING(500), allowNull: true }],
      ['metadata', { type: DataTypes.TEXT, allowNull: true }],
      ['isRead', { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }],
      ['readAt', { type: DataTypes.DATE, allowNull: true }],
    ]);

    // 3. Ensure default promo BREAK2026
    if (db.promoCodes) {
      await db.promoCodes.findOrCreate({
        where: { code: 'BREAK2026' },
        defaults: {
          title: 'Break Launch 2026',
          description: '15% OFF Luxury Farms & Desert Retreats across the UAE',
          discountType: 'percentage',
          discountValue: 15,
          minBookingAmount: 0,
          maxDiscount: 500,
          startDate: new Date('2026-01-01T00:00:00.000Z'),
          endDate: new Date('2027-12-31T23:59:59.000Z'),
          usageLimit: 1000,
          usedCount: 0,
          status: 'Active',
        },
      });
    }
  } catch (err) {
    console.error('[ensureSchema] Error syncing schema:', err.message);
  }
}

module.exports = ensureSchema;
