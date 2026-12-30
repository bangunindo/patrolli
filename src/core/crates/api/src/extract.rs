// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use crate::response::ResponseError;
use axum::extract::{
    FromRequest, FromRequestParts,
    rejection::{JsonRejection, PathRejection, QueryRejection},
};
use axum::http::StatusCode;

#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Path), rejection(ResponseError))]
pub(crate) struct ApiPath<T>(pub T);

#[derive(FromRequestParts)]
#[from_request(via(axum::extract::Query), rejection(ResponseError))]
pub(crate) struct ApiQuery<T>(pub T);

/// Supports repeated keys such as `role_ids=a&role_ids=b`.
#[derive(FromRequestParts)]
#[from_request(via(axum_extra::extract::Query), rejection(ResponseError))]
pub(crate) struct ApiMultiQuery<T>(pub T);

#[derive(FromRequest)]
#[from_request(via(axum::Json), rejection(ResponseError))]
pub(crate) struct ApiJson<T>(pub T);

impl From<PathRejection> for ResponseError {
    fn from(err: PathRejection) -> Self {
        if err.status().is_server_error() {
            return Self::from_status(err.status()).with_title("Internal server error");
        }
        Self::from_status(err.status()).with_title("Invalid path parameters")
    }
}

impl From<QueryRejection> for ResponseError {
    fn from(err: QueryRejection) -> Self {
        Self::from_status(err.status()).with_title("Invalid query parameters")
    }
}

impl From<axum_extra::extract::QueryRejection> for ResponseError {
    fn from(err: axum_extra::extract::QueryRejection) -> Self {
        Self::from_status(err.status()).with_title("Invalid query parameters")
    }
}

impl From<JsonRejection> for ResponseError {
    fn from(err: JsonRejection) -> Self {
        let status = err.status();
        let title = match status {
            StatusCode::UNSUPPORTED_MEDIA_TYPE => "Expected application/json",
            StatusCode::PAYLOAD_TOO_LARGE => "Request body too large",
            StatusCode::UNPROCESSABLE_ENTITY => "JSON does not match the expected request body",
            _ if matches!(err, JsonRejection::JsonSyntaxError(_)) => "Malformed JSON",
            _ => "Could not read request body",
        };
        Self::from_status(status).with_title(title)
    }
}
