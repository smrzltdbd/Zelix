package com.zelix.player;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.zelix.player.updater.ZelixUpdaterPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local native plugins must be registered before the bridge starts.
        registerPlugin(ZelixDevicePlugin.class);
        registerPlugin(ZelixUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
