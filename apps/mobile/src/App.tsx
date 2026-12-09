import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MwaAuthProvider } from './hooks/useMwaAuth';
import { ConnectScreen } from './screens/ConnectScreen';

export function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <MwaAuthProvider>
          <StatusBar style="light" />
          <ConnectScreen />
        </MwaAuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default App;
