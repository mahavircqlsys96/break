module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'blockedUsers',
    {
      id: {
        autoIncrement: true,
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
        primaryKey: true,
      },
      blockerId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      blockedUserId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      reason: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
    },
    {
      sequelize,
      tableName: 'blockedUsers',
      timestamps: true,
      indexes: [
        {
          name: 'PRIMARY',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'id' }],
        },
        {
          name: 'unique_blocker_blocked',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'blockerId' }, { name: 'blockedUserId' }],
        },
      ],
    }
  );
};
