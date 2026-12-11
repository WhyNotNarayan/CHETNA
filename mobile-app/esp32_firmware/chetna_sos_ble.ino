/*
  CHETNA Safety App - Physical SOS Button Firmware (3-Condition BLE Mesh-Relay)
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
#include <Preferences.h>

#define BUTTON_PIN 16
#define SERVICE_UUID        "19B10000-E8F2-537E-4F6C-D104768A1214"
#define CHARACTERISTIC_UUID "19B10001-E8F2-537E-4F6C-D104768A1214"

// Preeti's Registered Owner ID (Original Gadget Owner)
#define DEFAULT_VICTIM_ID "e0079b00-7d97-4cbd-8059-a3c7d948a715"

BLECharacteristic *pCharacteristic = NULL;
bool deviceConnected = false;
bool oldDeviceConnected = false;

int lastButtonState = HIGH;
unsigned long lastDebounceTime = 0;   
const unsigned long debounceDelay = 200; // 200ms debounce

Preferences preferences;
String victimId = DEFAULT_VICTIM_ID;

class ServerCallbacks: public BLEServerCallbacks {
    void onConnect(BLEServer* pServer) {
        deviceConnected = true;
        Serial.println("🟢 CHETNA App Connected via BLE (Condition 1/2 Active)!");
    }

    void onDisconnect(BLEServer* pServer) {
        deviceConnected = false;
        Serial.println("🔴 CHETNA App Disconnected. Entering Condition 3 (BLE Relay Mode)...");
    }
};

void setup() {
    Serial.begin(115200);
    pinMode(BUTTON_PIN, INPUT_PULLUP);

    preferences.begin("chetna", false);
    if (preferences.isKey("victimId")) {
        victimId = preferences.getString("victimId", DEFAULT_VICTIM_ID);
    } else {
        preferences.putString("victimId", DEFAULT_VICTIM_ID);
    }
    Serial.println("Initializing CHETNA SOS BLE for User ID: " + victimId);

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
}

void loop() {
    int currentButtonState = digitalRead(BUTTON_PIN);

    // Detect Falling Edge: Button transitions from HIGH (1) to LOW (0)
    if (currentButtonState == LOW && lastButtonState == HIGH) {
        if ((millis() - lastDebounceTime) > debounceDelay) {
            lastDebounceTime = millis();
            Serial.println("🚨 EMERGENCY: SOS PHYSICAL BUTTON PRESSED!");

            if (deviceConnected) {
                // Condition 1 & 2: Connected via BLE -> Send victimId (Preeti)
                pCharacteristic->setValue(victimId.c_str());
                pCharacteristic->notify();
                Serial.println("📡 SOS Signal (Victim ID: " + victimId + ") sent over BLE!");
            } else {
                // Condition 3: User A's phone is disconnected (Relay Mode)
                Serial.println("⚠️ User A phone disconnected. Broadcasting CHETNA_RELAY for nearby User B...");

                BLEAdvertising *pAdvertising = BLEDevice::getAdvertising();
                pAdvertising->stop();

                // Set manufacturer data payload with victim ID for nearby phones to catch
                BLEAdvertisementData advData;
                advData.setName("CHETNA_RELAY");
                advData.setManufacturerData(victimId.c_str());
                pAdvertising->setAdvertisementData(advData);

                pAdvertising->start();

                // Broadcast relay pulse for 5 seconds
                delay(5000);

                // Restore normal advertising
                pAdvertising->stop();
                BLEAdvertisementData normalData;
                normalData.setName("CHETNA_SOS");
                normalData.setCompleteServices(BLEUUID(SERVICE_UUID));
                pAdvertising->setAdvertisementData(normalData);
                pAdvertising->start();
                Serial.println("🔄 Returned to normal BLE advertising.");
            }
        }
    }

    lastButtonState = currentButtonState;

    // Handle BLE disconnection & auto-advertising restart
    if (!deviceConnected && oldDeviceConnected) {
        delay(500);
        BLEDevice::startAdvertising();
        Serial.println("🔄 Advertising restarted...");
        oldDeviceConnected = deviceConnected;
    }
    if (deviceConnected && !oldDeviceConnected) {
        oldDeviceConnected = deviceConnected;
    }

    delay(20);
}
