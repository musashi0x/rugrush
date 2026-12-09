import React, { useState } from 'react';
import {
  Image,
  StyleSheet,
  View,
  type ImageSourcePropType,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export interface TiledProps {
  source: ImageSourcePropType;
  /** Size of one tile in dp. */
  tileWidth: number;
  tileHeight: number;
  /** Tile only along x (a strip one tile tall). */
  horizontalOnly?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

/**
 * Repeats a seamless image at an exact tile size. `resizeMode="repeat"` tiles at the image's
 * intrinsic size, which on Android means an upscaled, soft texture; this draws real tiles.
 */
export function Tiled({
  source,
  tileWidth,
  tileHeight,
  horizontalOnly = false,
  style,
  children,
}: TiledProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((prev) =>
      Math.abs(prev.width - width) > 1 || Math.abs(prev.height - height) > 1
        ? { width, height }
        : prev,
    );
  };

  const cols = size.width > 0 ? Math.ceil(size.width / tileWidth) : 0;
  const rows = horizontalOnly ? (cols > 0 ? 1 : 0) : size.height > 0 ? Math.ceil(size.height / tileHeight) : 0;
  const tiles: React.ReactNode[] = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      tiles.push(
        <Image
          key={`${r}-${c}`}
          source={source}
          fadeDuration={0}
          resizeMode="stretch"
          style={[
            styles.tile,
            { left: c * tileWidth, top: r * tileHeight, width: tileWidth, height: tileHeight },
          ]}
        />,
      );
    }
  }

  return (
    <View style={[styles.box, style]} onLayout={onLayout}>
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {tiles}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    overflow: 'hidden',
  },
  tile: {
    position: 'absolute',
  },
});
