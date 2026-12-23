// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{Bgp, Csv, File, Format, Hash, Key, KeyKind, Prefix, Processor, Source, SourceKind};
use std::borrow::Cow;
use utoipa::openapi::RefOr;
use utoipa::openapi::schema::{ObjectBuilder, OneOfBuilder, Schema, Type};
use utoipa::{PartialSchema, ToSchema};

fn tagged_variant<T: ToSchema>(tag: impl Into<String>) -> RefOr<Schema> {
    // A closed object must declare the tag alongside its payload fields.
    let RefOr::T(Schema::Object(mut object)) = T::schema() else {
        unreachable!("lookup table variant payloads are object schemas");
    };
    object.properties.insert(
        "type".into(),
        ObjectBuilder::new()
            .schema_type(Type::String)
            .enum_values(Some([tag.into()]))
            .into(),
    );
    object.required.insert(0, "type".into());
    object.into()
}

fn register<T: ToSchema>(schemas: &mut Vec<(String, RefOr<Schema>)>) {
    schemas.push((T::name().into_owned(), T::schema()));
    T::schemas(schemas);
}

impl PartialSchema for Key {
    fn schema() -> RefOr<Schema> {
        OneOfBuilder::new()
            .item(tagged_variant::<Hash>(KeyKind::Hash.to_string()))
            .item(tagged_variant::<Prefix>(KeyKind::Prefix.to_string()))
            .into()
    }
}

impl ToSchema for Key {
    fn schemas(schemas: &mut Vec<(String, RefOr<Schema>)>) {
        register::<Hash>(schemas);
        register::<Prefix>(schemas);
    }
}

impl PartialSchema for Source {
    fn schema() -> RefOr<Schema> {
        OneOfBuilder::new()
            .item(tagged_variant::<File>(SourceKind::File.to_string()))
            .item(tagged_variant::<Processor>(
                SourceKind::Processor.to_string(),
            ))
            .item(tagged_variant::<Bgp>(SourceKind::Bgp.to_string()))
            .into()
    }
}

impl ToSchema for Source {
    fn schemas(schemas: &mut Vec<(String, RefOr<Schema>)>) {
        register::<File>(schemas);
        register::<Processor>(schemas);
        register::<Bgp>(schemas);
    }
}

impl PartialSchema for Format {
    fn schema() -> RefOr<Schema> {
        tagged_variant::<Csv>("csv")
    }
}

impl ToSchema for Format {
    fn name() -> Cow<'static, str> {
        Cow::Borrowed("LookupTableFileFormat")
    }

    fn schemas(schemas: &mut Vec<(String, RefOr<Schema>)>) {
        register::<Csv>(schemas);
    }
}
