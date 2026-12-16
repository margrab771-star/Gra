import { useCallback, useRef } from 'react';
import type { Camera } from '../engine/types';

export interface SmoothCameraState extends Camera {
  targetX: number;
  targetY: number;
}

export function useIsometricCamera(initialX: number, initialY: number, initialZoom = 1.05) {
  const cameraRef = useRef<SmoothCameraState>({
    x: initialX,
    y: initialY,
    zoom: initialZoom,
    targetX: initialX,
    targetY: initialY,
    targetZoom: initialZoom,
  });

  const dragState = useRef<{
    active: boolean;
    moved: boolean;
    wasMultiTouch: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    pinchDist: number | null;
    lastMidX: number;
    lastMidY: number;
  }>({
    active: false,
    moved: false,
    wasMultiTouch: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    pinchDist: null,
    lastMidX: 0,
    lastMidY: 0,
  });

  const centerOn = useCallback((x: number, y: number, zoom = 1.05) => {
    cameraRef.current = {
      x,
      y,
      zoom,
      targetX: x,
      targetY: y,
      targetZoom: zoom,
    };
  }, []);

  const zoomBy = useCallback((factor: number, pivotX?: number, pivotY?: number) => {
    const cam = cameraRef.current;
    const nextZoom = Math.max(0.4, Math.min(2.6, cam.targetZoom * factor));
    if (pivotX === undefined || pivotY === undefined) {
      cam.targetZoom = nextZoom;
      return;
    }
    const scaleChange = nextZoom / cam.targetZoom;
    cam.targetX = pivotX - (pivotX - cam.targetX) * scaleChange;
    cam.targetY = pivotY - (pivotY - cam.targetY) * scaleChange;
    cam.targetZoom = nextZoom;
  }, []);

  const stepCameraAnimation = useCallback(() => {
    const cam = cameraRef.current;
    const lerp = 0.28;
    if (Math.abs(cam.targetX - cam.x) > 0.05) {
      cam.x += (cam.targetX - cam.x) * lerp;
    } else {
      cam.x = cam.targetX;
    }
    if (Math.abs(cam.targetY - cam.y) > 0.05) {
      cam.y += (cam.targetY - cam.y) * lerp;
    } else {
      cam.y = cam.targetY;
    }
    if (Math.abs(cam.targetZoom - cam.zoom) > 0.0008) {
      cam.zoom += (cam.targetZoom - cam.zoom) * lerp;
    } else {
      cam.zoom = cam.targetZoom;
    }
  }, []);

  const onMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    dragState.current = {
      active: true,
      moved: false,
      wasMultiTouch: false,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      pinchDist: null,
      lastMidX: 0,
      lastMidY: 0,
    };
  }, []);

  const onMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragState.current.active) return;
    const dx = e.clientX - dragState.current.lastX;
    const dy = e.clientY - dragState.current.lastY;
    if (Math.hypot(e.clientX - dragState.current.startX, e.clientY - dragState.current.startY) > 5) {
      dragState.current.moved = true;
    }
    dragState.current.lastX = e.clientX;
    dragState.current.lastY = e.clientY;

    const cam = cameraRef.current;
    cam.x += dx;
    cam.y += dy;
    cam.targetX += dx;
    cam.targetY += dy;
  }, []);

  const onMouseUp = useCallback((): boolean => {
    const wasClick = !dragState.current.moved;
    dragState.current.active = false;
    return wasClick;
  }, []);

  const onWheel = useCallback(
    (e: React.WheelEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.13 : 0.885;
      zoomBy(factor, px, py);
    },
    [zoomBy]
  );

  const onTouchStart = useCallback((e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      dragState.current = {
        active: true,
        moved: false,
        wasMultiTouch: false,
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastY: t.clientY,
        pinchDist: null,
        lastMidX: 0,
        lastMidY: 0,
      };
    } else if (e.touches.length >= 2) {
      const d = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const rect = e.currentTarget.getBoundingClientRect();
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
      dragState.current.active = true;
      dragState.current.pinchDist = d;
      dragState.current.lastMidX = midX;
      dragState.current.lastMidY = midY;
      dragState.current.moved = true;
      dragState.current.wasMultiTouch = true;
    }
  }, []);

  const onTouchMove = useCallback(
    (e: React.TouchEvent<HTMLCanvasElement>) => {
      if (e.touches.length === 1 && dragState.current.active) {
        const t = e.touches[0];
        const dx = t.clientX - dragState.current.lastX;
        const dy = t.clientY - dragState.current.lastY;
        // 12px fingertip jitter threshold prevents accidental building/plot clicks during touch pan
        if (
          Math.hypot(t.clientX - dragState.current.startX, t.clientY - dragState.current.startY) > 12
        ) {
          dragState.current.moved = true;
        }
        dragState.current.lastX = t.clientX;
        dragState.current.lastY = t.clientY;
        const cam = cameraRef.current;
        cam.x += dx;
        cam.y += dy;
        cam.targetX += dx;
        cam.targetY += dy;
      } else if (e.touches.length >= 2) {
        const d = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const rect = e.currentTarget.getBoundingClientRect();
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;

        if (dragState.current.pinchDist === null) {
          dragState.current.active = true;
          dragState.current.pinchDist = d;
          dragState.current.lastMidX = midX;
          dragState.current.lastMidY = midY;
          dragState.current.moved = true;
          dragState.current.wasMultiTouch = true;
          return;
        }

        const mdx = midX - dragState.current.lastMidX;
        const mdy = midY - dragState.current.lastMidY;
        const cam = cameraRef.current;
        cam.x += mdx;
        cam.y += mdy;
        cam.targetX += mdx;
        cam.targetY += mdy;

        if (dragState.current.pinchDist > 5 && d > 5) {
          const rawRatio = d / dragState.current.pinchDist;
          const clampedRatio = Math.max(0.7, Math.min(1.45, rawRatio));
          zoomBy(clampedRatio, midX, midY);
        }

        dragState.current.pinchDist = d;
        dragState.current.lastMidX = midX;
        dragState.current.lastMidY = midY;
        dragState.current.moved = true;
        dragState.current.wasMultiTouch = true;
      }
    },
    [zoomBy]
  );

  const onTouchEnd = useCallback((e: React.TouchEvent<HTMLCanvasElement>): boolean => {
    if (e.touches.length === 1) {
      // Smooth transition from 2-finger pinch back to 1-finger pan without jump or phantom tap
      const t = e.touches[0];
      dragState.current.active = true;
      dragState.current.lastX = t.clientX;
      dragState.current.lastY = t.clientY;
      dragState.current.pinchDist = null;
      dragState.current.moved = true;
      dragState.current.wasMultiTouch = true;
      return false;
    }
    if (e.touches.length >= 2) {
      const d = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const rect = e.currentTarget.getBoundingClientRect();
      dragState.current.pinchDist = d;
      dragState.current.lastMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
      dragState.current.lastMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
      dragState.current.moved = true;
      dragState.current.wasMultiTouch = true;
      return false;
    }

    const wasTap =
      dragState.current.active && !dragState.current.moved && !dragState.current.wasMultiTouch;
    dragState.current.active = false;
    dragState.current.pinchDist = null;
    dragState.current.wasMultiTouch = false;
    return wasTap;
  }, []);

  const onTouchCancel = useCallback(() => {
    dragState.current.active = false;
    dragState.current.moved = false;
    dragState.current.wasMultiTouch = false;
    dragState.current.pinchDist = null;
  }, []);

  return {
    cameraRef,
    centerOn,
    zoomBy,
    stepCameraAnimation,
    handlers: {
      onMouseDown,
      onMouseMove,
      onMouseUp,
      onWheel,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
  };
}
