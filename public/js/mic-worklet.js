// Runs on the audio thread and passes the microphone's sound to the page.
registerProcessor("mic", class extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.frame = new Float32Array(options.processorOptions.size);
    this.at = 0;
  }

  process([input]) {
    for (const sample of input[0] ?? []) {
      this.frame[this.at++] = sample;
      if (this.at === this.frame.length) {
        this.port.postMessage(this.frame);
        this.at = 0;
      }
    }
    return true;
  }
});
