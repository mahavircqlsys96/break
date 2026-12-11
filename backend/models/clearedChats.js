module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'clearedChats',
    {
      id: {
        autoIncrement: true,
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
        primaryKey: true,
      },
      roomId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      userId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      clearedBeforeMessageId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
        defaultValue: 0,
      },
      clearedAt: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      isHidden: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
    },
    {
      sequelize,
      tableName: 'clearedChats',
      timestamps: true,
      indexes: [
        {
          name: 'PRIMARY',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'id' }],
        },
        {
          name: 'unique_cleared_room_user',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'roomId' }, { name: 'userId' }],
        },
      ],
    }
  );
};
