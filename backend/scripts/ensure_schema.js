/**
 * Idempotent startup schema sync for columns added after initial deployment.
 * Ensures live databases have all required columns before handling API requests.
 */
async function ensureSchema(db) {
  try {
    const qi = db.sequelize.getQueryInterface();
    const { DataTypes } = db.Sequelize;
    const usersTable = db.users.getTableName();
    const existingCols = await qi.describeTable(usersTable);

    const requiredUserColumns = [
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
      ['admin_commission', { type: DataTypes.DECIMAL(5, 2), allowNull: true, defaultValue: 15.00 }],
    ];

    for (const [colName, colDef] of requiredUserColumns) {
      if (!existingCols[colName]) {
        await qi.addColumn(usersTable, colName, colDef);
        console.log(`[ensureSchema] Added missing column users.${colName}`);
      }
    }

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
