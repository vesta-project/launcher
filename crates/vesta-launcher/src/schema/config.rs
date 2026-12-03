// @generated automatically by Diesel CLI.

diesel::table! {
    app_config (id) {
        id -> Integer,
        background_hue -> Integer,
        theme -> Text,
        language -> Text,
        max_download_threads -> Integer,
        default_max_memory -> Integer,
        java_path -> Nullable<Text>,
        default_game_dir -> Nullable<Text>,
        auto_update_enabled -> Bool,
        notification_enabled -> Bool,
        startup_check_updates -> Bool,
        autostart_enabled -> Bool,
        show_tray_icon -> Bool,
        minimize_to_tray -> Bool,
        reduced_motion -> Bool,
        last_window_width -> Integer,
        last_window_height -> Integer,
        debug_logging -> Bool,
        notification_retention_days -> Integer,
        active_account_uuid -> Nullable<Text>,
        theme_id -> Text,
        theme_mode -> Text,
        theme_primary_hue -> Integer,
        theme_primary_sat -> Nullable<Integer>,
        theme_primary_light -> Nullable<Integer>,
        theme_style -> Text,
        theme_gradient_enabled -> Bool,
        theme_gradient_angle -> Nullable<Integer>,
        theme_gradient_harmony -> Nullable<Text>,
        theme_gradient_type -> Nullable<Text>,
        theme_border_width -> Nullable<Integer>,
        setup_completed -> Bool,
        setup_step -> Integer,
        tutorial_completed -> Bool,
        use_dedicated_gpu -> Bool,
        telemetry_enabled -> Bool,
        discord_presence_enabled -> Bool,
        auto_install_dependencies -> Bool,
        default_width -> Integer,
        default_height -> Integer,
        default_java_args -> Nullable<Text>,
        default_environment_variables -> Nullable<Text>,
        default_pre_launch_hook -> Nullable<Text>,
        default_wrapper_command -> Nullable<Text>,
        default_post_exit_hook -> Nullable<Text>,
        default_min_memory -> Integer,
        default_launcher_action_on_launch -> Text,
        theme_window_effect -> Nullable<Text>,
        theme_background_opacity -> Nullable<Integer>,
        theme_data -> Nullable<Text>,
        ui_chrome_mode_enabled -> Bool,
        proxy_enabled -> Bool,
        proxy_url -> Nullable<Text>,
        proxy_apply_to_games -> Bool,
        artifact_cache_max_bytes -> BigInt,
        default_sandbox_preset -> Text,
        default_sandbox_wrapper_nesting -> Text,
        default_sandbox_extra_paths -> Text,
        manual_mod_dependency_policy -> Text,
        theme_window_effect_strength -> Integer,
        motion_style -> Text,
    }
}

diesel::table! {
    global_java_paths (id) {
        id -> Integer,
        major_version -> Integer,
        path -> Text,
        is_managed -> Bool,
        is_active -> Bool,
    }
}

diesel::table! {
    keybinding_commands (command_id) {
        command_id -> Text,
        handler_id -> Text,
        label -> Text,
        description -> Text,
        category -> Text,
        default_chord -> Nullable<Text>,
        current_chord -> Nullable<Text>,
        customized -> Bool,
        available -> Bool,
        sort_order -> Integer,
    }
}

diesel::table! {
    library_layout (id) {
        id -> Integer,
        layout -> Text,
    }
}

diesel::allow_tables_to_appear_in_same_query!(
    app_config,
    global_java_paths,
    keybinding_commands,
    library_layout,
);
