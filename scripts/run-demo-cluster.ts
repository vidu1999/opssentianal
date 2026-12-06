import { startDemoPaymentServer } from '../services/demo-payment/src/index';
import { startDemoDeliveryServer } from '../services/demo-delivery/src/index';
import { startDemoStoreServer } from '../services/demo-store/src/index';
import { LOCAL_DEMO_KEYS } from '../apps/api/src/database/seed.service';

async function main() {
  const apiEndpoint = process.env.INTERNAL_API_URL || 'http://127.0.0.1:4000';
  const bindHost = process.env.DEMO_BIND_HOST || '127.0.0.1';

  const payment = await startDemoPaymentServer({
    port: Number(process.env.DEMO_PAYMENT_PORT || 4102),
    bindHost,
    apiEndpoint,
    ingestionKey: LOCAL_DEMO_KEYS['demo-payment'],
  });

  const delivery = await startDemoDeliveryServer({
    port: Number(process.env.DEMO_DELIVERY_PORT || 4103),
    bindHost,
    apiEndpoint,
    ingestionKey: LOCAL_DEMO_KEYS['demo-delivery'],
  });

  const store = await startDemoStoreServer({
    port: Number(process.env.DEMO_STORE_PORT || 4101),
    bindHost,
    apiEndpoint,
    ingestionKey: LOCAL_DEMO_KEYS['demo-store'],
    paymentUrl: `http://127.0.0.1:${payment.port}`,
    deliveryUrl: `http://127.0.0.1:${delivery.port}`,
    onScenarioBroadcast: (scenario) => {
      payment.setScenario(scenario);
      delivery.setScenario(scenario);
      // eslint-disable-next-line no-console
      console.log(`[Demo Cluster] Active synthetic scenario switched to: ${scenario}`);
    },
  });

  // eslint-disable-next-line no-console
  console.log(
    `[OpsSentinel Demo Cluster] Store=:${store.port} Payment=:${payment.port} Delivery=:${delivery.port} -> API=${apiEndpoint}`,
  );

  // Periodic synthetic checkout traffic driver
  const driveTraffic = async () => {
    try {
      await fetch(`http://127.0.0.1:${store.port}/api/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ synthetic: true }),
      });
    } catch {
      // Ignore transient startup errors
    }
  };

  setInterval(() => {
    void driveTraffic();
  }, 6000);
  void driveTraffic();
}

void main();
