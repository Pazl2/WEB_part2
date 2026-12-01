'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('Parkings', {
      id: {
        type: Sequelize.INTEGER,
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
      },
      name: { type: Sequelize.STRING(100), allowNull: false },
      country: { type: Sequelize.STRING(60), allowNull: false },
      city: { type: Sequelize.STRING(80), allowNull: false },
      address: { type: Sequelize.STRING(200), allowNull: true },
      // Длину описания (до 2000 символов) проверяет код, см. config/limits.js
      description: { type: Sequelize.TEXT, allowNull: true },
      // Цена за ночь в евро; 0 — бесплатно
      pricePerNight: { type: Sequelize.DECIMAL(8, 2), allowNull: false, defaultValue: 0 },
      // Число мест для фур (1–1000), проверяется в коде
      capacity: { type: Sequelize.INTEGER, allowNull: true },
      hasShower: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      hasSecurity: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      hasCafe: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      // Владелец записи; при удалении пользователя его стоянки удаляются каскадом
      userId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Users', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    // Индексы под фильтр по стране и выборку стоянок пользователя
    await queryInterface.addIndex('Parkings', ['country'], { name: 'parkings_country_idx' });
    await queryInterface.addIndex('Parkings', ['userId'], { name: 'parkings_user_id_idx' });
  },
  async down(queryInterface) {
    // Индексы удаляются вместе с таблицей
    await queryInterface.dropTable('Parkings');
  },
};
