module.exports = function (sequelize, DataTypes) {
  return sequelize.define(
    'propertyCalendar',
    {
      id: {
        autoIncrement: true,
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
        primaryKey: true,
      },
      propertyId: {
        type: DataTypes.BIGINT.UNSIGNED,
        allowNull: false,
      },
      date: {
        type: DataTypes.DATEONLY,
        allowNull: false,
      },
      isBlocked: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      priceOverride: {
        type: DataTypes.DECIMAL(12, 2),
        allowNull: true,
        defaultValue: null,
      },
      note: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
    },
    {
      sequelize,
      tableName: 'propertyCalendar',
      timestamps: true,
      indexes: [
        {
          name: 'PRIMARY',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'id' }],
        },
        {
          name: 'unique_property_calendar_date',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'propertyId' }, { name: 'date' }],
        },
        {
          name: 'idx_propertyCalendar_propertyId',
          using: 'BTREE',
          fields: [{ name: 'propertyId' }],
        },
      ],
    }
  );
};
