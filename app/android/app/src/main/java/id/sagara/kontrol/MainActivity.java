package id.sagara.kontrol;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SagaraVault.class);
        super.onCreate(savedInstanceState);
    }
}
