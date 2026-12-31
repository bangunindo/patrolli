// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

mod api_router;
mod authorization;
mod error;
mod extract;
mod handlers;
pub mod jwt;
mod response;
pub mod state;
use utoipa::{
    Modify,
    openapi::security::{HttpAuthScheme, HttpBuilder, SecurityScheme},
};

use crate::api_router::{Access::*, ApiRouter};
use crate::handlers::{
    OrderByDirection, auth, endpoints, health, hosts, items, listeners, lookup_tables, nodes,
    pipelines, processors, roles, sinks, templates, users,
};
use crate::state::AppState;
use axum::extract::MatchedPath;
use axum::http::{Method, Request, header};
use axum::{Router, middleware, response::Response, routing::MethodFilter};
use patrolli::{
    authz::Action::{
        ConfigCreate, ConfigDelete, ConfigEdit, ConfigView, PipelinesCreate, RolesView,
    },
    config::cluster::CorsConfig,
};
use std::sync::Arc;
use std::time::Duration;
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;
use tower_http::{compression::CompressionLayer, decompression::RequestDecompressionLayer};
use tracing::{Span, debug, field::Empty, info, info_span};
use utoipa::OpenApi;
use uuid::Uuid;

struct SecurityAddon;

impl Modify for SecurityAddon {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        if let Some(components) = &mut openapi.components {
            components.add_security_scheme(
                "bearerAuth",
                SecurityScheme::Http(
                    HttpBuilder::new()
                        .scheme(HttpAuthScheme::Bearer)
                        .bearer_format("JWT")
                        .build(),
                ),
            );
        }
    }
}

#[derive(OpenApi)]
#[openapi(
    nest(
        (path = "/api/v1/auth", api=auth::AuthHandler),
        (path = "/health", api=health::HealthHandler),
        (path = "/api/v1", api=templates::TemplatesHandler),
        (path = "/api/v1", api=items::ItemsHandler),
        (path = "/api/v1", api=processors::ProcessorsHandler),
        (path = "/api/v1", api=hosts::HostsHandler),
        (path = "/api/v1", api=nodes::NodesHandler),
        (path = "/api/v1", api=endpoints::EndpointsHandler),
        (path = "/api/v1", api=sinks::SinksHandler),
        (path = "/api/v1", api=listeners::ListenersHandler),
        (path = "/api/v1", api=roles::RolesHandler),
        (path = "/api/v1", api=lookup_tables::LookupTablesHandler),
        (path = "/api/v1", api=users::UsersHandler),
        (path = "/api/v1", api=pipelines::PipelinesHandler),
    ),
    components(
        schemas(
            OrderByDirection,
        )
    ),
    tags(
        (name = "auth", description = "Authentication endpoints"),
        (name = "health", description = "Health check endpoints"),
        (name = "hosts", description = "Host management endpoints"),
        (name = "nodes", description = "Cluster node management endpoints"),
        (name = "lookup_tables", description = "Lookup table management endpoints"),
        (name = "items", description = "Item management endpoints"),
        (name = "templates", description = "Template management endpoints"),
        (name = "roles", description = "Cluster role definitions and grants"),
        (name = "users", description = "User management endpoints"),
        (name = "pipelines", description = "Pipeline canvas endpoints"),
    ),
    info(
        title = "Patrolli API",
        description = "RESTful API for Patrolli monitoring system",
    ),
    modifiers(&SecurityAddon)
)]
pub struct ApiDoc;

/// The route template a request matched, e.g. `/api/v1/items/{item_id}`.
///
/// Deliberately not the URI: a raw path carries ids, which would hand the throttle layer a fresh
/// signature per request and blow its LRU. Falls back to the path when nothing matched (404s, and
/// any position where routing has not run yet) — see the test at the bottom of this file, which
/// pins the fact that a layer added with `Router::layer` does see `MatchedPath`.
fn matched_route<B>(req: &Request<B>) -> &str {
    req.extensions()
        .get::<MatchedPath>()
        .map(MatchedPath::as_str)
        .unwrap_or_else(|| req.uri().path())
}

/// Per-request span every API log line inherits.
///
/// `user` starts empty and is recorded by [`jwt::require_auth`] once the token verifies.
/// `request_id` is excluded from the throttle signature in `init_logging`.
fn request_span<B>(req: &Request<B>) -> Span {
    info_span!(
        target: "patrolli::api",
        "request",
        request_id = %Uuid::now_v7(),
        method = %req.method(),
        route = %matched_route(req),
        user = Empty,
    )
}

/// Audit trail for successful writes under `/api/v1`, outside `/api/v1/auth`.
///
/// One event per mutation instead of one per handler; `method`, `route`, `user` and
/// `request_id` come from [`request_span`]. Only observes the response.
async fn audit_mutation(req: axum::extract::Request, next: middleware::Next) -> Response {
    let is_mutation = !matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS)
        && req.uri().path().starts_with("/api/v1/")
        && !req.uri().path().starts_with("/api/v1/auth/");
    let res = next.run(req).await;
    if is_mutation && res.status().is_success() {
        info!(
            target: "patrolli::api::audit",
            status = res.status().as_u16(),
            "config mutated"
        );
    }
    res
}

/// Creates the main API router with all routes configured
// deprecated endpoints are still routed until their clients migrate
#[allow(deprecated)]
pub fn create_router(state: AppState, cors_config: &Option<CorsConfig>) -> Router {
    let state = Arc::new(state);

    let router = ApiRouter::new(state)
        .route(MethodFilter::GET, "/health", Public, health::health_check)
        .route(
            MethodFilter::GET,
            "/api/v1/nodes",
            Permission(ConfigView),
            nodes::list_nodes,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/nodes/{id}/links",
            Permission(ConfigView),
            nodes::get_node_links,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/hosts",
            Permission(ConfigView),
            hosts::list_hosts,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/hosts",
            Permission(ConfigCreate),
            hosts::create_host,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/hosts/{id}",
            Permission(ConfigEdit),
            hosts::update_host,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/hosts/{id}",
            Permission(ConfigDelete),
            hosts::delete_host,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/templates",
            Permission(ConfigView),
            templates::list_templates,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/templates/{id}",
            Permission(ConfigView),
            templates::get_template,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/templates",
            Permission(ConfigCreate),
            templates::create_template,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/templates/{id}",
            Permission(ConfigEdit),
            templates::update_template,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/templates/{id}",
            Permission(ConfigDelete),
            templates::delete_template,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/templates/link/{id}",
            AllOf(&[ConfigEdit, ConfigCreate]),
            templates::link_template,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/templates/unlink/{id}",
            Permission(ConfigEdit),
            templates::unlink_template,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/templates/apply",
            AllOf(&[ConfigEdit, ConfigCreate]),
            templates::apply_template,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/templates/unapply",
            Permission(ConfigEdit),
            templates::unapply_template,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/items",
            Permission(ConfigView),
            items::list_items,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/items/by-state",
            Permission(ConfigView),
            items::list_items_by_state,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/items/template/{template_id}",
            Permission(ConfigCreate),
            items::create_template_item,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/items/host/{host_id}",
            Permission(ConfigCreate),
            items::create_host_item,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/items/{item_id}",
            Permission(ConfigView),
            items::get_item,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/items/{item_id}/ip-stats",
            Permission(ConfigView),
            items::get_item_ip_stats,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/items/{item_id}/host",
            Permission(ConfigEdit),
            items::update_host_item,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/items/{item_id}/template",
            Permission(ConfigEdit),
            items::update_template_item,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/items/{item_id}/applied-template",
            Permission(ConfigEdit),
            items::update_applied_template_item,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/items/{item_id}",
            Permission(ConfigDelete),
            items::delete_item,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/items/{item_id}/execute-now",
            Permission(ConfigEdit),
            items::execute_now,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/endpoints",
            Permission(ConfigView),
            endpoints::list_endpoints,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/endpoints",
            Permission(ConfigCreate),
            endpoints::create_endpoint,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/endpoints/{endpoint_id}",
            Permission(ConfigEdit),
            endpoints::update_endpoint,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/endpoints/{endpoint_id}",
            Permission(ConfigDelete),
            endpoints::delete_endpoint,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/lookup-tables",
            Permission(ConfigView),
            lookup_tables::list_lookup_tables,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/lookup-tables",
            Permission(ConfigCreate),
            lookup_tables::create_lookup_table,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/lookup-tables/{lookup_table_id}",
            Permission(ConfigView),
            lookup_tables::get_lookup_table,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/lookup-tables/{lookup_table_id}",
            Permission(ConfigEdit),
            lookup_tables::update_lookup_table,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/lookup-tables/{lookup_table_id}",
            Permission(ConfigDelete),
            lookup_tables::delete_lookup_table,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/listeners",
            Permission(ConfigView),
            listeners::list_listeners,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/listeners",
            Permission(ConfigCreate),
            listeners::create_listener,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/listeners/{listener_id}",
            Permission(ConfigEdit),
            listeners::update_listener,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/listeners/{listener_id}",
            Permission(ConfigDelete),
            listeners::delete_listener,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/sinks",
            Permission(ConfigView),
            sinks::list_sinks,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/sinks",
            Permission(ConfigCreate),
            sinks::create_sink,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/sinks/{sink_id}",
            Permission(ConfigView),
            sinks::get_sink,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/sinks/{sink_id}",
            Permission(ConfigEdit),
            sinks::update_sink,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/sinks/{sink_id}",
            Permission(ConfigDelete),
            sinks::delete_sink,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/processors",
            Permission(ConfigView),
            processors::list_processors,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/processors/{processor_id}",
            Permission(ConfigEdit),
            processors::update_processor,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/pipelines",
            Authenticated,
            pipelines::list_pipelines,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/pipelines",
            Permission(PipelinesCreate),
            pipelines::create_pipeline,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/pipelines/{pipeline_id}",
            Authenticated,
            pipelines::get_pipeline,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/pipelines/{pipeline_id}",
            ResourceScoped,
            pipelines::delete_pipeline,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/pipelines/{pipeline_id}",
            ResourceScoped,
            pipelines::update_pipeline,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/pipelines/{pipeline_id}/canvases/{canvas_id}/graph",
            Authenticated,
            pipelines::get_pipeline_graph,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/pipelines/{pipeline_id}/canvases/{canvas_id}/graph",
            ResourceScoped,
            pipelines::update_pipeline_graph,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/pipelines/{pipeline_id}/canvases/{canvas_id}/nodes/{node_id}",
            Authenticated,
            pipelines::get_pipeline_node,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/pipelines/{pipeline_id}/canvases/{canvas_id}/nodes/{node_id}",
            ResourceScoped,
            pipelines::update_pipeline_node,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/pipelines/{pipeline_id}/owner",
            ResourceScoped,
            pipelines::transfer_pipeline_ownership,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/pipelines/{pipeline_id}/invitations",
            ResourceScoped,
            pipelines::list_pipeline_invitations,
        )
        .route(
            MethodFilter::PATCH,
            "/api/v1/pipelines/{pipeline_id}/invitations",
            ResourceScoped,
            pipelines::patch_pipeline_invitations,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/roles",
            Permission(RolesView),
            roles::list_roles,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/roles/catalog",
            ResourceScoped,
            roles::role_catalog,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/roles/{role_id}",
            Permission(RolesView),
            roles::get_role,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/roles",
            ResourceScoped,
            roles::create_role,
        )
        .route(
            MethodFilter::PATCH,
            "/api/v1/roles/{role_id}",
            ResourceScoped,
            roles::update_role,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/roles/{role_id}",
            ResourceScoped,
            roles::delete_role,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/users",
            ResourceScoped,
            users::list_users,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/users",
            ResourceScoped,
            users::create_user,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/users/summary",
            ResourceScoped,
            users::get_user_summary,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/users/{user_id}",
            ResourceScoped,
            users::get_user,
        )
        .route(
            MethodFilter::PATCH,
            "/api/v1/users/{user_id}",
            ResourceScoped,
            users::update_user,
        )
        .route(
            MethodFilter::DELETE,
            "/api/v1/users/{user_id}",
            ResourceScoped,
            users::delete_user,
        )
        .route(
            MethodFilter::PUT,
            "/api/v1/users/{user_id}/role",
            ResourceScoped,
            users::assign_user_role,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/users/{user_id}/unlink-sso",
            ResourceScoped,
            users::unlink_sso,
        )
        .websocket(
            "/ws/v1/items/subscribe_stats",
            Permission(ConfigView),
            items::subscribe_stats::ws_subscribe_stats,
        )
        .websocket(
            "/ws/v1/pipelines/{pipeline_id}/canvases/{canvas_id}/nodes/{node_id}/preview",
            Authenticated,
            pipelines::preview_pipeline_node::ws_preview_pipeline_node,
        )
        .route(
            MethodFilter::GET,
            "/api/v1/auth/capabilities",
            Authenticated,
            auth::capabilities,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/auth/login",
            Public,
            auth::login,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/auth/logout",
            Public,
            auth::logout,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/auth/refresh",
            Public,
            auth::refresh,
        )
        .route(
            MethodFilter::POST,
            "/api/v1/auth/change-password",
            ResourceScoped,
            auth::change_password,
        )
        .mount_public_swagger()
        .finish();

    // CORS configuration
    let mut cors = CorsLayer::new()
        .allow_headers(vec![
            header::ACCEPT,
            header::ACCEPT_LANGUAGE,
            header::AUTHORIZATION,
            header::CONTENT_LANGUAGE,
            header::CONTENT_TYPE,
        ])
        .allow_methods(vec![
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
            Method::PATCH,
        ])
        .allow_credentials(true)
        .expose_headers(vec![])
        .max_age(std::time::Duration::from_secs(60 * 60));

    if let Some(cors_config) = cors_config {
        cors = cors.allow_origin(cors_config.allow_origins.clone());
    }

    router
        .layer(cors)
        // Inside the trace layer, so the audit event inherits the request span.
        .layer(middleware::from_fn(audit_mutation))
        .layer(
            TraceLayer::new_for_http()
                .make_span_with(request_span)
                .on_request(())
                // `.ctx()` already logs every 5xx once; tower-http's default would log it again.
                .on_failure(())
                .on_response(
                    |res: &axum::http::Response<_>, latency: Duration, _: &Span| {
                        debug!(
                            target: "patrolli::api",
                            status = res.status().as_u16(),
                            latency_ms = latency.as_millis(),
                            "request completed"
                        );
                    },
                ),
        )
        .layer(RequestDecompressionLayer::new())
        .layer(CompressionLayer::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::routing::get;
    use std::sync::{Arc, Mutex};

    /// Pins the assumption the request span rests on: a layer added with `Router::layer` runs
    /// *outside* routing, so it is not obvious that `MatchedPath` is in the extensions yet. If a
    /// future axum changes that, `route` silently degrades to the raw URI and every request id in
    /// the path becomes its own throttle signature — so this asserts the template, not the path.
    #[tokio::test]
    async fn the_request_span_sees_the_route_template_not_the_uri() {
        let seen: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let sink = seen.clone();

        let app = Router::new()
            .route("/api/items/{item_id}", get(|| async { "ok" }))
            // mounted exactly where `TraceLayer` is in `create_router`
            .layer(axum::middleware::from_fn(
                move |req: Request<axum::body::Body>, next: axum::middleware::Next| {
                    let sink = sink.clone();
                    async move {
                        *sink.lock().unwrap() = Some(matched_route(&req).to_string());
                        next.run(req).await
                    }
                },
            ));

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        let body = reqwest::get(format!(
            "http://{addr}/api/items/0199a0e1-dead-beef-cafe-000000000000"
        ))
        .await
        .unwrap();
        assert_eq!(body.status(), 200);
        server.abort();

        assert_eq!(
            seen.lock().unwrap().as_deref(),
            Some("/api/items/{item_id}"),
            "route must be the low-cardinality template, not the URI with the id in it"
        );
    }

    #[test]
    fn role_action_schema_uses_wire_names() {
        let schemas = ApiDoc::openapi().components.unwrap().schemas;
        let action = serde_json::to_value(&schemas["Action"]).unwrap();
        assert_eq!(
            action["enum"],
            serde_json::json!(patrolli::authz::Action::ALL)
        );
    }

    #[test]
    fn openapi_doc_builds_without_overflow() {
        // Regression: recursive ToSchema types (e.g. AttributeFilter) used to
        // stack-overflow during openapi() generation.
        let doc = ApiDoc::openapi();
        assert!(!doc.paths.paths.is_empty());
    }

    /// `info(version)` is left out so utoipa fills it from Cargo; a literal there goes stale.
    #[test]
    fn api_doc_version_is_the_crates() {
        assert_eq!(ApiDoc::openapi().info.version, env!("CARGO_PKG_VERSION"));
    }
}
