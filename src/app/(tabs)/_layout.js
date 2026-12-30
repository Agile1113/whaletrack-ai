import { Tabs } from 'expo-router';
import React from 'react';
import { Text } from 'react-native';
import { C } from '../../components/ui';

function TabGlyph({ glyph, color }) {
  return (
    <Text style={{ color, fontSize: 18, fontWeight: '700', lineHeight: 22 }}>
      {glyph}
    </Text>
  );
}

function HomeTabIcon({ color }) {
  return <TabGlyph color={color} glyph="⌂" />;
}

function SearchTabIcon({ color }) {
  return <TabGlyph color={color} glyph="⌕" />;
}

function FundsTabIcon({ color }) {
  return <TabGlyph color={color} glyph="▤" />;
}

function AlertsTabIcon({ color }) {
  return <TabGlyph color={color} glyph="◈" />;
}

function ProfileTabIcon({ color }) {
  return <TabGlyph color={color} glyph="◉" />;
}

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.accent,
        tabBarInactiveTintColor: C.muted,
        tabBarStyle: {
          backgroundColor: '#081A2E',
          borderTopColor: C.border,
          borderTopWidth: 1,
          height: 62,
          paddingTop: 7,
          paddingBottom: 6,
        },
        tabBarLabelStyle: {
          fontSize: 10,
          fontWeight: '700',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Home', tabBarAccessibilityLabel: 'Home dashboard', tabBarIcon: HomeTabIcon }}
      />
      <Tabs.Screen
        name="search"
        options={{ title: 'Search', tabBarAccessibilityLabel: 'Search stocks', tabBarIcon: SearchTabIcon }}
      />
      <Tabs.Screen
        name="funds"
        options={{ title: 'Funds', tabBarAccessibilityLabel: 'Browse funds', tabBarIcon: FundsTabIcon }}
      />
      <Tabs.Screen
        name="alerts"
        options={{ title: 'Alerts', tabBarAccessibilityLabel: 'Position alerts', tabBarIcon: AlertsTabIcon }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profile', tabBarAccessibilityLabel: 'Profile and settings', tabBarIcon: ProfileTabIcon }}
      />
    </Tabs>
  );
}
