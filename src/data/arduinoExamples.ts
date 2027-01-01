import type { SketchFile } from '../../shared/arduinoSketch.mjs';

export interface ArduinoExample {
  id: string;
  name: string;
  fileName: string;
  description: string;
  code: string;
  files?: SketchFile[];
}

export const DEFAULT_BLINK_SKETCH = `// Blink — turns the LED on pin 13 ON for 500 ms, then OFF for 500 ms.

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
`;

export const DEFAULT_ARDUINO_SKETCH = {
  sketchCode: DEFAULT_BLINK_SKETCH,
  sketchFileName: 'Blink.ino',
  boardFqbn: 'arduino:avr:uno',
};

export const BARE_MINIMUM_SKETCH = `void setup() {
  // Put your setup code here, to run once:
}

void loop() {
  // Put your main code here, to run repeatedly:
}
`;

export const ARDUINO_EXAMPLES: ArduinoExample[] = [
  {
    id: 'blink',
    name: '01. Basics / Blink',
    fileName: 'Blink.ino',
    description: 'Blinks the LED on pin 13 every 500 ms.',
    code: DEFAULT_BLINK_SKETCH,
  },
  {
    id: 'bare-minimum',
    name: '01. Basics / BareMinimum',
    fileName: 'BareMinimum.ino',
    description: 'Minimal empty setup() and loop() skeleton.',
    code: BARE_MINIMUM_SKETCH,
  },
  {
    id: 'serial-hello',
    name: '01. Basics / Serial Counter',
    fileName: 'SerialCounter.ino',
    description: 'Prints a counter to Serial at 9600 baud and blinks D13.',
    code: `// Serial Counter — prints an incrementing count to Serial Monitor.

int counter = 0;

void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  Serial.println("Circuit Studio Serial ready");
}

void loop() {
  digitalWrite(13, HIGH);
  Serial.print("tick:");
  Serial.println(counter++);
  delay(250);
  digitalWrite(13, LOW);
  delay(250);
}
`,
  },
  {
    id: 'serial-echo',
    name: '01. Basics / Serial Echo',
    fileName: 'SerialEcho.ino',
    description: 'Send a line in the Serial Monitor to see it echoed back at 9600 baud.',
    code: `void setup() {
  Serial.begin(9600);
  Serial.println("Echo ready");
}

void loop() {
  if (Serial.available()) {
    Serial.write(Serial.read());
  }
}
`,
  },
  {
    id: 'board-readings',
    name: '02. Plotter / Board Readings',
    fileName: 'BoardReadings.ino',
    description: 'Stream A0, volts on a 5 V Uno, and D2 to Live readings at 9600 baud.',
    code: `// Open Live readings, select the port and connect at 9600 baud.
void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
}

void loop() {
  int raw = analogRead(A0);
  Serial.print("A0:");
  Serial.print(raw);
  Serial.print(",volts:");
  Serial.print(raw * (5.0 / 1023.0), 3);
  Serial.print(",D2:");
  Serial.println(digitalRead(2));
  delay(100);
}
`,
  },
  {
    id: 'serial-plotter-wave',
    name: '02. Plotter / Sine & Cosine Wave',
    fileName: 'SineWavePlotter.ino',
    description: 'Outputs labeled sine & cosine values for the Serial Plotter.',
    code: `// Sine & Cosine Wave — open the Serial Plotter tab to visualize.

float phase = 0.0;

void setup() {
  Serial.begin(9600);
}

void loop() {
  float s = sin(phase) * 50.0 + 50.0;
  float c = cos(phase) * 50.0 + 50.0;
  Serial.print("sin:");
  Serial.print(s, 2);
  Serial.print(",cos:");
  Serial.println(c, 2);
  phase += 0.18;
  delay(60);
}
`,
  },
  {
    id: 'blink-files',
    name: 'Blink & Serial (multiple files)',
    fileName: 'BlinkSerial.ino',
    description: 'Blinks the built-in LED and plots its state using a header, C++ and a second Arduino tab.',
    code: `#include "Led.h"

void setup() {
  Serial.begin(9600);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  showState(true);
  showState(false);
}
`,
    files: [
      { name: 'Led.h', text: '#pragma once\n\nvoid setLed(bool on);\n' },
      {
        name: 'Led.cpp',
        text: `#include <Arduino.h>
#include "Led.h"

void setLed(bool on) {
  digitalWrite(LED_BUILTIN, on ? HIGH : LOW);
}
`,
      },
      {
        name: 'Report.ino',
        text: `// Arduino combines the .ino tabs before compiling.
void showState(bool on) {
  setLed(on);
  Serial.print("led:");
  Serial.println(on ? 1 : 0);
  delay(500);
}
`,
      },
    ],
  },
  {
    id: 'fade-pwm',
    name: '03. Analog / Fade (PWM D9)',
    fileName: 'Fade.ino',
    description: 'Fades an LED connected to PWM pin D9 using analogWrite().',
    code: `// Fade — smoothly fades an LED on PWM pin 9.

const int ledPin = 9;
int brightness = 0;
int fadeAmount = 5;

void setup() {
  pinMode(ledPin, OUTPUT);
}

void loop() {
  analogWrite(ledPin, brightness);
  brightness += fadeAmount;
  if (brightness <= 0 || brightness >= 255) {
    fadeAmount = -fadeAmount;
  }
  delay(30);
}
`,
  },
  {
    id: 'digital-button',
    name: '02. Digital / Button Control (D2 → D13)',
    fileName: 'ButtonLed.ino',
    description: 'Reads a switch on D2 (INPUT_PULLUP) and drives the LED on D13.',
    code: `// Button LED — connect a switch between D2 and GND.

const int buttonPin = 2;
const int ledPin = 13;

void setup() {
  pinMode(buttonPin, INPUT_PULLUP);
  pinMode(ledPin, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int pressed = (digitalRead(buttonPin) == LOW);
  digitalWrite(ledPin, pressed ? HIGH : LOW);
  Serial.print("button:");
  Serial.println(pressed ? 1 : 0);
  delay(100);
}
`,
  },
];
