import {useCallback, useEffect, useRef, useState} from 'react';
import {highlightCommand, type LedRange, testCommand, type WledSegment} from '../lib/wled';

const RECONNECT_DELAY = 1000;

export function useWledConnection() {
  const socketRef = useRef<WebSocket | null>(null);
  const disposeRef = useRef<() => void>(() => {});
  const layoutRef = useRef<{segments: WledSegment[]; matrix?: {w: number; h: number}}>({segments: []});
  const previewRef = useRef<{segments: WledSegment[]; count: number} | null>(null);
  const [status, setStatus] = useState({
    connecting: false,
    connected: false,
    error: false,
  });
  const [started, setStarted] = useState(false);

  useEffect(() => () => disposeRef.current(), []);

  const connect = useCallback((ip: string) => {
    disposeRef.current();
    layoutRef.current = {segments: []};
    previewRef.current = null;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;

    disposeRef.current = () => {
      disposed = true;
      clearTimeout(timer);
      socket?.close();
      socketRef.current = null;
    };

    function scheduleReconnect() {
      if (disposed || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        open();
      }, RECONNECT_DELAY);
    }

    function open() {
      if (disposed) return;
      setStatus((current) => ({
        ...current,
        connecting: true,
        connected: false,
      }));
      try {
        const currentSocket = new WebSocket(`ws://${ip}/ws`);
        socket = currentSocket;
        socketRef.current = currentSocket;
        const isCurrent = () => !disposed && socket === currentSocket;
        currentSocket.addEventListener('open', () => {
          if (isCurrent()) setStatus({connecting: false, connected: true, error: false});
        });
        currentSocket.addEventListener('message', (event) => {
          if (!isCurrent()) return;
          try {
            const data = JSON.parse(event.data);
            if (data?.info?.leds) {
              const matrix = data.info.leds.matrix;
              if (matrix?.w !== layoutRef.current.matrix?.w || matrix?.h !== layoutRef.current.matrix?.h) {
                previewRef.current = null;
              }
              layoutRef.current.matrix = matrix;
            }
            if (Array.isArray(data?.state?.seg)) layoutRef.current.segments = data.state.seg;
            setStarted(true);
          } catch {
            // Ignore non-JSON messages; WLED can also stream binary live-view frames.
          }
        });
        currentSocket.addEventListener('error', () => {
          if (!isCurrent()) return;
          setStatus({connecting: false, connected: false, error: true});
          currentSocket.close();
          scheduleReconnect();
        });
        currentSocket.addEventListener('close', () => {
          if (!isCurrent()) return;
          setStatus((current) => ({
            ...current,
            connecting: false,
            connected: false,
          }));
          scheduleReconnect();
        });
      } catch {
        setStatus({connecting: false, connected: false, error: true});
        scheduleReconnect();
      }
    }
    open();
  }, []);

  const send = useCallback((command: unknown) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(command));
  }, []);

  const highlight = useCallback(
    (length: number, ranges: LedRange[]) => {
      if (socketRef.current?.readyState !== WebSocket.OPEN || !layoutRef.current.segments.length) return;
      const {segments, matrix} = layoutRef.current;
      const command = highlightCommand(length, ranges, segments, matrix);
      previewRef.current ??= {segments, count: 0};
      previewRef.current.count = Math.max(previewRef.current.count, command.seg.length);
      send(command);
    },
    [send],
  );

  const test = useCallback(() => {
    if (socketRef.current?.readyState !== WebSocket.OPEN) return;
    send(testCommand(previewRef.current?.segments, previewRef.current?.count));
    previewRef.current = null;
  }, [send]);

  return {...status, started, connect, highlight, test};
}
