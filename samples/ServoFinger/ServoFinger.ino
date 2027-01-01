// Circuit Studio: D9 -> S1 (knuckle), D10 -> S2 (middle), D11 -> S3 (tip).
// Uses the Arduino Servo library's default 544–2400 us pulse range.
#include <Servo.h>

Servo knuckle, middle, tip;
bool sweep = true;
int frame = 0;

void pose(int first, int second, int third) {
  knuckle.write(first);
  middle.write(second);
  tip.write(third);
}

void setup() {
  knuckle.attach(9);
  middle.attach(10);
  tip.attach(11);
  pose(0, 0, 0);
  Serial.begin(9600);
  Serial.println(F("1/2/3: single joint   o: open   h: half   c: curl   a: auto"));
}

int bend(int step, int degrees) {
  float t = constrain(step, 0, 75) / 75.0;
  return round(degrees * t * t * (3 - 2 * t));
}

void loop() {
  // The serial monitor can hold a single pose instead of sweeping.
  switch (Serial.read()) {
    case '1': sweep = false; pose(45, 0, 0); break;
    case '2': sweep = false; pose(0, 75, 0); break;
    case '3': sweep = false; pose(0, 0, 50); break;
    case 'o': sweep = false; pose(0, 0, 0); break;
    case 'h': sweep = false; pose(35, 50, 30); break;
    case 'c': sweep = false; pose(90, 110, 80); break;
    case 'a': sweep = true; frame = 0; break;
  }

  if (sweep) {
    // Deliberately request more travel than the three stops in component.json.
    int step = (frame <= 130 ? frame : 260 - frame) - 20;
    pose(bend(step, 90), bend(step - 9, 110), bend(step - 18, 80));
    frame = (frame + 1) % 260;
  }
  delay(20);
}
