'use strict';
module.exports = {
  async up(queryInterface, Sequelize) {
    // Координаты стоянки (градусы, 6 знаков ≈ 10 см). Задаются парой: код проверяет,
    // что заполнены оба поля или ни одно, см. utils/parkingInput.js
    await queryInterface.addColumn('Parkings', 'latitude', {
      type: Sequelize.DECIMAL(9, 6),
      allowNull: true,
    });
    await queryInterface.addColumn('Parkings', 'longitude', {
      type: Sequelize.DECIMAL(9, 6),
      allowNull: true,
    });
  },
  async down(queryInterface) {
    await queryInterface.removeColumn('Parkings', 'longitude');
    await queryInterface.removeColumn('Parkings', 'latitude');
  },
};
