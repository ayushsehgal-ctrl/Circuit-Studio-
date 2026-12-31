/*
 * Circuit Studio — Stage 3 Sample Sketch (Arduino Uno / ATmega328P)
 *
 * Compile with arduino-cli:
 *   arduino-cli core install arduino:avr
 *   arduino-cli compile --fqbn arduino:avr:uno --output-dir build samples/stage3_demo
 *
 * Wiring in Circuit Studio:
 *   - D13 -> 220Ω resistor -> LED (D1) -> GND   (Blinks every 500 ms)
 *   - D2  -> Switch (SW1)  -> GND               (Active-LOW input with INPUT_PULLUP)
 *   - D8  -> 220Ω resistor -> LED (D2) -> GND   (Mirrors switch state + prints Serial text)
 *   - D9~ -> 220Ω resistor -> LED (D3) -> GND   (Hardware PWM brightness steps: 10% -> 50% -> 94%)
 */

const int PIN_BLINK = 13;
const int PIN_SWITCH = 2;
const int PIN_SW_LED = 8;
const int PIN_PWM_LED = 9;

const uint8_t PWM_LEVELS[3] = { 25, 128, 240 };

int lastSwitchState = -1;
uint8_t blinkTicks = 0;
uint8_t pwmTicks = 0;
uint8_t pwmIndex = 0;
bool blinkState = false;

void setup() {
  pinMode(PIN_BLINK, OUTPUT);
  pinMode(PIN_SW_LED, OUTPUT);
  pinMode(PIN_PWM_LED, OUTPUT);
  pinMode(PIN_SWITCH, INPUT_PULLUP);

  Serial.begin(9600);
  Serial.println("Circuit Studio Ready");
  analogWrite(PIN_PWM_LED, PWM_LEVELS[pwmIndex]);
}

void loop() {
  int sw = digitalRead(PIN_SWITCH);
  if (sw != lastSwitchState) {
    lastSwitchState = sw;
    if (sw == LOW) {
      digitalWrite(PIN_SW_LED, HIGH);
      Serial.println("SW: CLOSED");
    } else {
      digitalWrite(PIN_SW_LED, LOW);
      Serial.println("SW: OPEN");
    }
  }

  delay(10);

  if (++blinkTicks >= 50) {
    blinkTicks = 0;
    blinkState = !blinkState;
    digitalWrite(PIN_BLINK, blinkState ? HIGH : LOW);
  }

  if (++pwmTicks >= 25) {
    pwmTicks = 0;
    pwmIndex = (pwmIndex + 1) % 3;
    analogWrite(PIN_PWM_LED, PWM_LEVELS[pwmIndex]);
  }
}
