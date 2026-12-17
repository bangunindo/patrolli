// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use std::sync::Arc;

use axum::{
    Extension, Router,
    extract::Request,
    handler::Handler,
    middleware::{Next, from_fn, from_fn_with_state},
    response::IntoResponse,
    routing::{MethodFilter, MethodRouter, any, on},
};
use patrolli::authz::{Action, Actor, Resource};
use utoipa::OpenApi;
use utoipa_swagger_ui::SwaggerUi;

use crate::{ApiDoc, authorization::require, jwt::require_auth, state::AppState};

#[derive(Clone, Copy)]
pub(crate) enum Access {
    Public,
    Authenticated,
    Permission(Action),
    AllOf(&'static [Action]),
    ResourceScoped,
}

pub(crate) struct ApiRouter {
    router: Router<Arc<AppState>>,
    state: Arc<AppState>,
}

impl ApiRouter {
    pub(crate) fn new(state: Arc<AppState>) -> Self {
        Self {
            router: Router::new(),
            state,
        }
    }

    pub(crate) fn route<H, T>(
        self,
        method: MethodFilter,
        path: &str,
        access: Access,
        handler: H,
    ) -> Self
    where
        H: Handler<T, Arc<AppState>>,
        T: 'static,
    {
        self.register(path, access, on(method, handler), false)
    }

    pub(crate) fn websocket<H, T>(self, path: &str, access: Access, handler: H) -> Self
    where
        H: Handler<T, Arc<AppState>>,
        T: 'static,
    {
        self.register(path, access, any(handler), true)
    }

    fn register(
        mut self,
        path: &str,
        access: Access,
        mut route: MethodRouter<Arc<AppState>>,
        websocket: bool,
    ) -> Self {
        if matches!(access, Access::Permission(_) | Access::AllOf(_)) {
            let authorize = from_fn(
                move |Extension(actor): Extension<Actor>, request: Request, next: Next| {
                    let result = check_permission(&actor, &access);
                    async move {
                        match result {
                            Ok(()) => next.run(request).await,
                            Err(err) => err.into_response(),
                        }
                    }
                },
            );
            // Axum stores `any` handlers as fallbacks, not as individual methods.
            route = if websocket {
                route.layer(authorize)
            } else {
                route.route_layer(authorize)
            };
        }
        if !matches!(access, Access::Public) {
            route = route.layer(from_fn_with_state(self.state.clone(), require_auth));
        }
        self.router = self.router.route(path, route);
        self
    }

    pub(crate) fn mount_public_swagger(mut self) -> Self {
        self.router = self
            .router
            .merge(SwaggerUi::new("/swagger-ui").url("/api-docs/openapi.json", ApiDoc::openapi()));
        self
    }

    pub(crate) fn finish(self) -> Router {
        self.router.with_state(self.state)
    }
}

fn check_permission(actor: &Actor, access: &Access) -> Result<(), crate::response::ResponseError> {
    let actions = match access {
        Access::Permission(action) => std::slice::from_ref(action),
        Access::AllOf(actions) => actions,
        Access::Public | Access::Authenticated | Access::ResourceScoped => return Ok(()),
    };
    for &action in actions {
        require(actor, action, Resource::Global)?;
    }
    Ok(())
}
