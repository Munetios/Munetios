const SOUNDS = { chime: [880, 1320], soft: [523, 659], bell: [1046, 1568], pop: [660, 990] };

export async function playMailSound({ sound, soundAsset }) {
    if (sound === "none") return;
    if (soundAsset) {
        const audio = new Audio(`/api/mail/v1/assets/${encodeURIComponent(soundAsset)}`);
        await audio.play();
        return;
    }
    const context = new AudioContext();
    setTimeout(() => { void context.close().catch(() => {}); }, 1000);
    (SOUNDS[sound] || SOUNDS.chime).forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        gain.connect(context.destination);
        const start = context.currentTime + index * 0.14;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
        oscillator.start(start);
        oscillator.stop(start + 0.32);
    });
    if (context.state === "suspended") await context.resume();
}
