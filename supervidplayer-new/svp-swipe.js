/*!
 * New SuperVidPlayer: one turn of the mouse wheel, or one swipe on a touchpad, is one step.
 *
 * A touchpad goes on sending events after the fingers leave it, slower and slower, sometimes for seconds. When the page is
 * busy, the browser adds several of them up into one big one. So what counts is the speed (distance over time), never the
 * size of an event: it's only another swipe when the speed had gone down and then clearly goes up again, or after a pause.
 */
const PAUSE = 400; // after this long without events, whatever comes is a new swipe
const SLICE = 48; // the speed is measured over at least this long
const START = 24; // how far a swipe goes before it counts

/** Returns a function for wheel events. It answers 1 or -1 when one means the next or the previous one, otherwise 0. */
export function swipeReader() {
  let last = -Infinity; // the event before
  let turned = -Infinity; // the last step
  let way = 0; // and its direction
  let sum = 0;
  let waiting = true; // for this swipe to go far enough
  let mouse = false;
  let sliceAt = 0; // the slice being measured
  let sliceSum = 0;
  let before = 0; // the speed of the slice before
  let peak = 0; // the fastest since the last step, and the slowest after that
  let low = Infinity;
  let rising = 0; // slices in a row that are clearly faster than the slowest

  const begin = () => { sum = 0; waiting = true; };
  function step(now, direction) {
    turned = now;
    way = direction;
    sum = 0;
    waiting = false;
    peak = before = rising = 0;
    low = Infinity;
    return direction;
  }
  return (event) => {
    const now = event.timeStamp; // when it happened, even if the page was busy
    const distance = event.deltaY * (event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 800 : 1);
    if (!distance) return 0;
    const direction = Math.sign(distance);
    const size = Math.abs(distance);
    const gap = now - last;
    last = now;

    // A mouse wheel has notches, which are all as big
    const notch = event.deltaMode === 1 || size >= 80 && Math.abs(event.wheelDeltaY || 0) % 120 === 0;
    if (gap > PAUSE) mouse = notch;
    else if (!notch) mouse = false;
    if (mouse) return gap > 160 || direction !== way || now - turned > 450 ? step(now, direction) : 0;

    if (gap > PAUSE) begin();
    const held = gap > SLICE * 1.5; // the page was busy, so the speed here says nothing
    if (!waiting && direction !== way) { // gliding never turns around
      if (now - turned < 150) return 0;
      begin();
    }
    if (waiting) {
      sum += distance;
      if (Math.abs(sum) < START) return 0;
      sliceAt = now;
      sliceSum = 0;
      return step(now, Math.sign(sum));
    }

    if (held) { sliceAt = now; sliceSum = rising = 0; return 0; }
    sliceSum += size;
    const time = now - sliceAt;
    if (time < SLICE) return 0;
    const speed = sliceSum / time;
    sliceAt = now;
    sliceSum = 0;
    // Everything needs two slices in a row, so events that were added up don't look like another swipe
    const steady = Math.min(speed, before);
    before = speed;
    rising = speed > 0.4 && low < peak * 0.7 && speed > low * 1.6 ? rising + 1 : 0;
    if (!rising) {
      if (steady > peak) peak = low = steady; // this swipe is still getting faster
      else low = Math.min(low, speed);
    }
    if (rising >= 2 && now - turned > 250) return step(now, direction);
    // Turning a smooth wheel without stopping: it doesn't slow down, as gliding does
    if (now - turned > 1500 && speed > 0.5 && low > peak * 0.7) return step(now, direction);
    return 0;
  };
}
