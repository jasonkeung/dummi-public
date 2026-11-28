import React from 'react';
import { Routes, Route } from 'react-router-dom';
import GamesHome from './GamesHome';
import GamesProfile from './GamesProfile';
import WordleApp from './wordle/WordleApp';
import WordleHistory from './wordle/WordleHistory';
import OurConnectionsApp from './ourconnections/OurConnectionsApp';
import OurConnectionsV2App from './ourconnectionsv2/OurConnectionsV2App';
import ConnectionsGallery from './connections/ConnectionsGallery';
import ConnectionsCreate from './connections/ConnectionsCreate';
import ConnectionsEditGame from './connections/ConnectionsEditGame';
import ConnectionsPlay from './connections/ConnectionsPlay';
import WordHuntApp from './wordhunt/WordHuntApp';
import WordHuntHistory from './wordhunt/WordHuntHistory';
import TowerDefenseApp from './towerdefense/App.jsx';
import { GamesSettingsProvider } from './GamesSettingsContext';
import './games-theme.css';

export default function GamesApp() {
  return (
    <GamesSettingsProvider>
      <Routes>
        <Route index element={<GamesHome />} />
        <Route path="profile" element={<GamesProfile />} />
        <Route path="wordle" element={<WordleApp />} />
        <Route path="wordle/history" element={<WordleHistory />} />
        <Route path="ourconnections" element={<OurConnectionsApp />} />
        <Route path="ourconnections-v2" element={<OurConnectionsV2App />} />
        <Route path="connections" element={<ConnectionsGallery />} />
        <Route path="connections/create" element={<ConnectionsCreate />} />
        <Route path="connections/edit/:code" element={<ConnectionsEditGame />} />
        <Route path="connections/:code" element={<ConnectionsPlay />} />
        <Route path="wordhunt" element={<WordHuntApp />} />
        <Route path="wordhunt/history" element={<WordHuntHistory />} />
        <Route path="towerdefense" element={<TowerDefenseApp />} />
      </Routes>
    </GamesSettingsProvider>
  );
}
