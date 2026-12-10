package id.sagara.kontrol;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "SagaraVault")
public class SagaraVault extends Plugin {
    private static final String KEY_ALIAS = "sagara.access";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences("sagara-vault", Context.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (existing != null || !create) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
            KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    @PluginMethod
    public synchronized void load(PluginCall call) {
        SharedPreferences preferences = preferences();
        String encoded = preferences.getString("access", null);
        if (encoded == null) {
            call.resolve(new JSObject());
            return;
        }
        try {
            byte[] iv = Base64.decode(preferences.getString("iv", ""), Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, iv));
            byte[] decrypted = cipher.doFinal(Base64.decode(encoded, Base64.NO_WRAP));
            JSObject result = new JSObject();
            result.put("access", new JSObject(new String(decrypted, StandardCharsets.UTF_8)));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Akses tersimpan tidak dapat dibaca.");
        }
    }

    @PluginMethod
    public synchronized void save(PluginCall call) {
        JSObject access = call.getObject("access");
        if (access == null) {
            call.reject("Data akses HP tidak tersedia.");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            byte[] encrypted = cipher.doFinal(access.toString().getBytes(StandardCharsets.UTF_8));
            boolean saved = preferences().edit()
                .putString("access", Base64.encodeToString(encrypted, Base64.NO_WRAP))
                .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .commit();
            if (saved) call.resolve();
            else call.reject("Akses HP tidak dapat disimpan.");
        } catch (Exception error) {
            call.reject("Akses HP tidak dapat disimpan.");
        }
    }
}
