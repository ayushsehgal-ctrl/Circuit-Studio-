/*
 * Circuit Studio — Standard Blink Sample Sketch (Arduino Uno / ATmega328P)
 *
 * Compile with arduino-cli:
 *   arduino-cli compile --fqbn arduino:avr:uno --output-dir build samples/blink
 */

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  digitalWrite(LED_BUILTIN, HIGH);
  delay(500);
  digitalWrite(LED_BUILTIN, LOW);
  delay(500);
}
