module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'bookingChangeRequests',
    {
      id: {
        autoIncrement: true,
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
        primaryKey: true,
      },
      bookingId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      requestedBy: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      hostId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      currentCheckIn: {
        type: DataTypes.DATEONLY,
        allowNull: true,
      },
      currentCheckOut: {
        type: DataTypes.DATEONLY,
        allowNull: true,
      },
      currentAdults: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
      },
      currentChildren: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 0,
      },
      currentGuestCount: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
      },
      newCheckIn: {
        type: DataTypes.DATEONLY,
        allowNull: true,
      },
      newCheckOut: {
        type: DataTypes.DATEONLY,
        allowNull: true,
      },
      newAdults: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
      },
      newChildren: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 0,
      },
      newGuestCount: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        defaultValue: 1,
      },
      newBringPet: {
        type: DataTypes.ENUM('yes', 'no'),
        allowNull: false,
        defaultValue: 'no',
      },
      priceDifference: {
        type: DataTypes.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0.0,
      },
      newTotalAmount: {
        type: DataTypes.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0.0,
      },
      reason: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      status: {
        type: DataTypes.ENUM('Pending', 'Approved', 'Rejected', 'Cancelled'),
        allowNull: false,
        defaultValue: 'Pending',
      },
      hostResponseNote: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      respondedAt: {
        type: DataTypes.DATE,
        allowNull: true,
      },
    },
    {
      sequelize,
      tableName: 'bookingChangeRequests',
      timestamps: true,
      indexes: [
        {
          name: 'PRIMARY',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'id' }],
        },
        {
          name: 'idx_bookingChangeRequests_bookingId',
          using: 'BTREE',
          fields: [{ name: 'bookingId' }],
        },
        {
          name: 'idx_bookingChangeRequests_status',
          using: 'BTREE',
          fields: [{ name: 'status' }],
        },
      ],
    }
  );
};
