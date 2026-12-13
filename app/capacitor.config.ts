import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'id.sagara.kontrol',
  appName: 'SAGARA',
  webDir: 'dist',
  plugins: { FirebaseAuthentication: { providers: ['google.com'] } },
}

export default config
