import 'react-native-get-random-values';
import { Buffer } from 'buffer';
import { install } from 'react-native-quick-crypto';

if (typeof globalThis.Buffer === 'undefined') {
  globalThis.Buffer = Buffer;
}

if (typeof global !== 'undefined' && typeof global.Buffer === 'undefined') {
  global.Buffer = Buffer;
}

install();
