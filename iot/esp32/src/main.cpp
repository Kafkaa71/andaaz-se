#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <HX711.h>
#include <time.h>
#if __has_include("../include/settings.h")
#include "../include/settings.h"
#else
#include "../include/settings.example.h"
#endif

WiFiClientSecure tls;
PubSubClient mqtt(tls);
HX711 scale;
String clip;
unsigned long retryAt = 0;

void setup() {
  Serial.begin(115200);
  if (!strlen(MQTT_HOST) || !strlen(PRIVATE_KEY) || !COUNTS_PER_GRAM) {
    Serial.println("Configure settings.h and calibrate the unloaded scale.");
    return;
  }
  scale.begin(21, 22);
  if (!scale.wait_ready_timeout(3000)) {
    Serial.println("Scale unavailable");
    return;
  }
  scale.set_scale(COUNTS_PER_GRAM);
  scale.tare(10);
  WiFi.begin(WIFI_NAME, WIFI_PASSWORD);
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  tls.setCACert(ROOT_CA);
  tls.setCertificate(CERT);
  tls.setPrivateKey(PRIVATE_KEY);
  mqtt.setServer(MQTT_HOST, 8883);
  mqtt.setBufferSize(512);
  Serial.println("Enter clip ID, then video seconds on individual lines. Type tare to zero.");
}

void loop() {
  delay(10);
  if (WiFi.status() != WL_CONNECTED || time(nullptr) < 1700000000) return;
  if (!mqtt.connected() && (long)(millis() - retryAt) >= 0) {
    retryAt = millis() + 5000;
    if (mqtt.connect(DEVICE)) Serial.println("Connected");
  }
  mqtt.loop();
  if (!Serial.available()) return;
  String line = Serial.readStringUntil('\n');
  line.trim();
  if (line.length() == 32 && strspn(line.c_str(), "0123456789abcdef") == 32) {
    clip = line;
    Serial.println("Clip selected");
    return;
  }
  if (!scale.wait_ready_timeout(500)) return;
  if (line == "tare") { scale.tare(10); return; }
  char *end;
  double offset = strtod(line.c_str(), &end);
  if (!mqtt.connected() || !clip.length() || !line.length() || *end || !isfinite(offset) || offset < 0 || offset > 1800) {
    Serial.println("Check connection, clip ID and offset.");
    return;
  }
  double grams = scale.get_units(5);
  if (!isfinite(grams) || grams < 0 || grams > 100000) return;
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  char data[200];
  snprintf(data, sizeof(data), "{\"id\":\"%s\",\"videoSeconds\":%.3f,\"grams\":%.2f,\"capturedAt\":%lld}",
           clip.c_str(), offset, grams, (long long)tv.tv_sec * 1000 + tv.tv_usec / 1000);
  Serial.println(mqtt.publish("andaaz/" FAMILY "/" DEVICE "/readings", data) ? "Published" : "Publish failed");
}

