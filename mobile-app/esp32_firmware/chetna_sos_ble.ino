/*
  CHETNA Safety App - Physical SOS Button Firmware
  Board: ESP32 Dev Module (Original ESP32-WROOM-32 / DevKit V1)

  Wiring Instructions:
  - Push Button Pin 1 -> GPIO 13 (ESP32)
  - Push Button Pin 2 -> GND (ESP32)

  Internal INPUT_PULLUP is enabled. Unpressed = HIGH (1), Pressed = LOW (0).
*/

#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

#define BUTTON_PIN 13
#define SERVICE_UUID        "19B10000-E8F2-537E-4F6C-D104768A1214"
#define CHARACTERISTIC_UUID "19B10001-E8F2-537E-4F6C-D104768A1214"

BLECharacteristic *pCharacteristic = NULL;
bool deviceConnected = false;
bool oldDeviceConnected = false;

int lastButtonState = HIGH;
unsigned long lastDebounceTime = 0;
const unsigned long debounceDelay = 200; // 200ms debounce

class ServerCallbacks: public BLEServerCallbacks {
    void onConnect(BLEServer* pServer) {
        deviceConnected = true;
        Serial.println("🟢 CHETNA App Connected via BLE!");
    }

    void onDisconnect(BLEServer* pServer) {
        deviceConnected = false;
        Serial.println("🔴 CHETNA App Disconnected.");
    }
};

void setup() {
    Serial.begin(115200);
    pinMode(BUTTON_PIN, INPUT_PULLUP);

    Serial.println("Initializing CHETNA SOS BLE...");

    BLEDevice::init("CHETNA_SOS");
    BLEServer *pServer = BLEDevice::createServer();
    pServer->setCallbacks(new ServerCallbacks());

    BLEService *pService = pServer->createService(SERVICE_UUID);
    pCharacteristic = pService->createCharacteristic(
                        CHARACTERISTIC_UUID,
                        BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY
                      );
    pCharacteristic->addDescriptor(new BLE2902());
    pService->start();

    BLEAdvertising *pAdvertising = BLEDevice::getAdvertising();
    pAdvertising->addServiceUUID(SERVICE_UUID);
    pAdvertising->setScanResponse(true);
    pAdvertising->setMinPreferred(0x06);
    pAdvertising->setMinPreferred(0x12);
    BLEDevice::startAdvertising();

    Serial.println("✅ CHETNA_SOS BLE Ready & Advertising!");
    Serial.println("Connect Push Button to GPIO 13 and GND.");
}

void loop() {
    int currentButtonState = digitalRead(BUTTON_PIN);

    // Detect Falling Edge: Button transitions from HIGH (1) to LOW (0)
    if (currentButtonState == LOW && lastButtonState == HIGH) {
        if ((millis() - lastDebounceTime) > debounceDelay) {
            lastDebounceTime = millis();
            Serial.println("🚨 EMERGENCY: SOS PHYSICAL BUTTON PRESSED!");

            if (deviceConnected) {
                pCharacteristic->setValue("1");
                pCharacteristic->notify();
                Serial.println("📡 SOS Signal sent over BLE to CHETNA App!");
            } else {
                Serial.println("⚠️ Button pressed but CHETNA App is not connected via BLE.");
            }
        }
    }

    lastButtonState = currentButtonState;

    // Handle BLE disconnection & auto-advertising restart
    if (!deviceConnected && oldDeviceConnected) {
        delay(500); // Give bluetooth stack time to settle
        BLEDevice::startAdvertising(); // Restart advertising
        Serial.println("🔄 Advertising restarted...");
        oldDeviceConnected = deviceConnected;
    }
    if (deviceConnected && !oldDeviceConnected) {
        oldDeviceConnected = deviceConnected;
    }

    delay(20);
}
