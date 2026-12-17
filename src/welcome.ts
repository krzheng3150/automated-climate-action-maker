/// <reference types="chrome" />

import { mountCityPicker } from './city-picker';

document.addEventListener('DOMContentLoaded', () => {
  const container = document.getElementById('welcome-city-picker');
  if (container) {
    mountCityPicker({ container, showGeolocation: true });
  }
});
