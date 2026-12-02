'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    // Аватар — data URL изображения (jpeg/png/webp, до 150 КБ), поэтому TEXT
    await queryInterface.addColumn('Users', 'avatar', { type: Sequelize.TEXT, allowNull: true });
    await queryInterface.addColumn('Users', 'status', { type: Sequelize.STRING(100), allowNull: true });
    // Только дата без времени; публично отдаётся лишь вычисленный возраст
    await queryInterface.addColumn('Users', 'birthDate', { type: Sequelize.DATEONLY, allowNull: true });
    // Водительский стаж в годах (0–60, диапазон проверяет сервер)
    await queryInterface.addColumn('Users', 'drivingExperience', { type: Sequelize.INTEGER, allowNull: true });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('Users', 'drivingExperience');
    await queryInterface.removeColumn('Users', 'birthDate');
    await queryInterface.removeColumn('Users', 'status');
    await queryInterface.removeColumn('Users', 'avatar');
  },
};
